using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using PulleyController;

namespace HandPrint.Fast
{
    public sealed class FastForm:Form
    {
        FastProfile profile;
        FastEngine engine;
        readonly string data;
        string calibrationId;
        readonly SameHandPublisher publisher;
        readonly TextBox serverAddress = new TextBox { Width = 235 };
        readonly CheckBox share = new CheckBox { Text = "Send live results to SameHand", AutoSize = true };
        readonly Label bridgeStatus = LabelText("");
        readonly Label radioStatus = LabelText("");
        readonly Label temperatureStatus=LabelText("Temperature checked before RF starts; stop 70 C / reconnect <=55 C.");
        readonly ComboBox ports=new ComboBox{Width=190,DropDownStyle=ComboBoxStyle.DropDownList};
        readonly ComboBox primary=new ComboBox{Width=250,DropDownStyle=ComboBoxStyle.DropDownList};
        readonly NumericUpDown known=new NumericUpDown{Minimum=0,Maximum=6,Width=48};
        readonly Button connect=new Button{Text="Connect M6e",AutoSize=true};
        readonly Button boardSetup=new Button{Text="Set up current board",AutoSize=true};
        readonly Button loadProfile=new Button{Text="Load calibration",AutoSize=true};
        readonly Button refreshPorts=new Button{Text="Refresh ports",AutoSize=true};
        readonly Label result=LabelText("Connect to start the live preview.",18,true),quality=LabelText("Recorded calibration loaded; live response has not yet been checked."),timing=LabelText(""),status=LabelText("");
        readonly Label[] summaries=new Label[4];
        readonly DataGridView grid=new DataGridView{Dock=DockStyle.Fill,ReadOnly=true,AllowUserToAddRows=false,AllowUserToDeleteRows=false,RowHeadersVisible=false,
            BackgroundColor=Color.White,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill,SelectionMode=DataGridViewSelectionMode.FullRowSelect};
        readonly Timer timer=new Timer{Interval=50};
        SevenSession session;
        volatile FastFrame frame;
        StreamWriter predictions;
        string predictionPath;
        string connectionNotice;
        public FastForm(string profilePath,string folder,bool enablePublishing=true)
        {
            profilePath=BoardProfileExport.Resolve(profilePath,folder);
            profile=Json.Read<FastProfile>(File.ReadAllText(profilePath));engine=new FastEngine(profile,Stopwatch.Frequency);data=folder;
            calibrationId=SameHandMapper.CalibrationId(profilePath);
            known.Minimum=profile.Setup.MinimumCoverCount();known.Maximum=profile.Setup.MaximumCoverCount();
            radioStatus.Text="RF port "+BoardProfileExport.Antenna(profile)+" · United States / NA";
            var bridgeConfig=SameHandConfig.Load();bridgeConfig.Enabled=bridgeConfig.Enabled&&enablePublishing;serverAddress.Text=bridgeConfig.ServerUrl;share.Checked=bridgeConfig.Enabled;
            publisher=new SameHandPublisher(bridgeConfig);
            Text="HandPrint - approximate hand length";Size=new Size(1380,900);MinimumSize=new Size(1100,800);StartPosition=FormStartPosition.CenterScreen;
            Font=new Font("Segoe UI",10);BackColor=Color.FromArgb(249,245,236);
            var root=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=12,Padding=new Padding(20)};
            for(int i=0;i<12;i++)root.RowStyles.Add(new RowStyle(i==4?SizeType.Percent:SizeType.AutoSize,i==4?100:0));
            root.Controls.Add(LabelText("HandPrint / approximate hand length in inches",20,true));
            root.Controls.Add(LabelText("Wrist at the original mark  ·  Stop touching the middle fingertip  ·  Copper covers toward the wrist  ·  Keep Tag 1 uncovered."));
            var top=new FlowLayoutPanel{AutoSize=true,Dock=DockStyle.Fill};
            foreach(var port in SerialPorts.Available())ports.Items.Add(port);
            ports.SelectedIndex=SerialPorts.Preferred(ports.Items.Cast<PortChoice>().ToArray());
            primary.Items.AddRange(new object[]{"Codex / batch Bayes","RapID Gaussian (adapted)","Gamma renewal","Previous five-second view"});primary.SelectedIndex=2;
            top.Controls.Add(ports);top.Controls.Add(refreshPorts);top.Controls.Add(connect);top.Controls.Add(boardSetup);top.Controls.Add(loadProfile);top.Controls.Add(radioStatus);top.Controls.Add(LabelText("Colour and preview:"));top.Controls.Add(primary);top.Controls.Add(temperatureStatus);root.Controls.Add(top);
            refreshPorts.Click+=(s,e)=>RefreshPorts();
            boardSetup.Click+=(s,e)=>{try{OpenBoardSetup();}catch(Exception error){quality.Text=error.Message;}};
            loadProfile.Click+=(s,e)=>{try{LoadCalibration();}catch(Exception error){quality.Text=error.Message;}};
            var bridgeRow=new FlowLayoutPanel{AutoSize=true,Dock=DockStyle.Fill};
            var useServer=new Button{Text="Use server",AutoSize=true};
            bridgeRow.Controls.Add(share);bridgeRow.Controls.Add(serverAddress);bridgeRow.Controls.Add(useServer);bridgeRow.Controls.Add(bridgeStatus);root.Controls.Add(bridgeRow);
            useServer.Click+=(s,e)=>{try{publisher.Configure(serverAddress.Text,share.Checked);}catch(Exception error){bridgeStatus.Text=error.Message;}};
            share.CheckedChanged+=(s,e)=>{try{publisher.Configure(serverAddress.Text,share.Checked);}catch(Exception error){bridgeStatus.Text=error.Message;}};
            grid.Columns.Add("tag","Tag / wrist distance");grid.Columns[0].FillWeight=125;
            grid.Columns.Add("read","Latest batch");grid.Columns[1].FillWeight=80;
            grid.Columns.Add("age","Read age");grid.Columns[2].FillWeight=70;
            grid.Columns.Add("rssi","RSSI (dBm)");grid.Columns[3].FillWeight=65;
            foreach(string name in new[]{"Codex batch Bayes","RapID Gaussian","Gamma","Previous 5 seconds"})grid.Columns.Add(name,name);
            bool pendingBoard=File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"local-measurement-only.json"))&&profile.PatternCheckCaptureIds==null;
            for(int i=0;i<7;i++){grid.Rows.Add(pendingBoard?(i+1)+" · board calibration pending":(i+1)+(i==0?" · TOP / check":"")+"  ·  "+profile.Setup.PositionMm[i].Value.ToString("0.00",CultureInfo.InvariantCulture)+" mm","—","—","—","Waiting","Waiting","Waiting","Waiting");grid.Rows[i].Height=38;}
            grid.ColumnHeadersHeight=40;grid.DefaultCellStyle.SelectionBackColor=Color.FromArgb(220,231,225);grid.DefaultCellStyle.SelectionForeColor=Color.Black;
            root.Controls.Add(grid);root.Controls.Add(result);root.Controls.Add(quality);root.Controls.Add(timing);
            var comparisons=new TableLayoutPanel{AutoSize=true,Dock=DockStyle.Fill,ColumnCount=2,RowCount=2};
            for(int i=0;i<4;i++){summaries[i]=LabelText(primary.Items[i]+": waiting");summaries[i].MaximumSize=new Size(620,0);comparisons.Controls.Add(summaries[i],i%2,i/2);}root.Controls.Add(comparisons);
            var marks=new FlowLayoutPanel{AutoSize=true,Dock=DockStyle.Fill};var mark=new Button{Text="Mark known covered count",AutoSize=true};
            marks.Controls.Add(LabelText("Optional test label:"));marks.Controls.Add(known);marks.Controls.Add(mark);marks.Controls.Add(LabelText("Labels are saved for comparison; they do not train or force a result."));root.Controls.Add(marks);
            root.Controls.Add(LabelText("Open = uncovered-like  ·  Covered = covered-like  ·  ? = uncertain. Whole-mm output is an approximation; tag intervals are about 25 mm wide. It does not establish 1 mm accuracy."));
            root.Controls.Add(status);Controls.Add(root);
            connect.Click+=(s,e)=>{try{Toggle();connectionNotice=null;}catch(Exception error){connectionNotice=error.Message;quality.Text=error.Message;}};
            mark.Click+=(s,e)=>Mark();primary.SelectedIndexChanged+=(s,e)=>Render();timer.Tick+=(s,e)=>Render();timer.Start();
            FormClosing+=(s,e)=>{if(session!=null&&!session.Finished){session.Dispose();if(!session.Finished){e.Cancel=true;return;}}timer.Stop();publisher.Dispose();if(predictions!=null)predictions.Dispose();};
        }
        static Label LabelText(string value,int size=10,bool bold=false){return new Label{Text=value,AutoSize=true,MaximumSize=new Size(1300,0),Font=new Font("Segoe UI",size,bold?FontStyle.Bold:FontStyle.Regular),Margin=new Padding(3,5,3,5)};}
        void RefreshPorts()
        {
            var old=ports.SelectedItem as PortChoice;var choices=SerialPorts.Available();
            ports.Items.Clear();ports.Items.AddRange(choices.Cast<object>().ToArray());
            int found=old==null?-1:Array.FindIndex(choices,p=>p.Name==old.Name&&!p.IsBluetooth);
            ports.SelectedIndex=found>=0?found:SerialPorts.Preferred(choices);
        }
        void StopReader()
        {
            frame=null;
            if(session!=null&&!session.Finished){session.Dispose();if(!session.Finished)throw new InvalidOperationException("Wait for the current reader session to close.");}
            publisher.Update(SameHandMapper.Map(null,2,false,null,profile.Setup.LayoutId,calibrationId,Stopwatch.GetTimestamp(),Stopwatch.Frequency));
        }
        void ApplyProfile(string path)
        {
            StopReader();string active=BoardProfileExport.Activate(path,data);
            var next=Json.Read<FastProfile>(File.ReadAllText(active));var nextEngine=new FastEngine(next,Stopwatch.Frequency);
            profile=next;engine=nextEngine;calibrationId=SameHandMapper.CalibrationId(active);session=null;
            known.Minimum=profile.Setup.MinimumCoverCount();known.Maximum=profile.Setup.MaximumCoverCount();
            radioStatus.Text="RF port "+BoardProfileExport.Antenna(profile)+" · United States / NA";
            for(int i=0;i<7;i++)grid.Rows[i].Cells[0].Value=(i+1)+(i==0?" · TOP / check":"")+"  ·  "+profile.Setup.PositionMm[i].Value.ToString("0.00",CultureInfo.InvariantCulture)+" mm";
            RefreshPorts();Render();quality.Text="Current board calibration loaded. Connect M6e to start the live view.";
        }
        public void OpenBoardSetup()
        {
            StopReader();
            using(var setup=new BoardSetupForm(Path.Combine(data,"CurrentBoard")))
            {
                setup.ShowDialog(this);
                if(setup.ExportedProfilePath!=null)ApplyProfile(setup.ExportedProfilePath);
            }
        }
        void LoadCalibration()
        {
            using(var picker=new OpenFileDialog{Title="Choose a saved HandPrint fast calibration",Filter="Calibration JSON|*.json"})
                if(picker.ShowDialog(this)==DialogResult.OK)ApplyProfile(picker.FileName);
        }
        void Toggle()
        {
            if(session!=null&&session.Connected){session.Dispose();frame=null;return;}
            if(session!=null&&!session.Finished)throw new InvalidOperationException("Wait for the reader to close.");
            if(File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"local-measurement-only.json")))
            {
                string configured=Path.Combine(data,"CurrentBoard","setup.json");
                var expected=File.Exists(configured)?Json.Read<RowSetup>(File.ReadAllText(configured)):null;
                if(expected==null||profile.PatternCheckCaptureIds==null||profile.PatternCheckCaptureIds.Length!=expected.RequiredPatternCount()||
                    profile.Setup.Signature(profile.Open.HardwareSignature)!=expected.Signature(profile.Open.HardwareSignature)||
                    profile.Setup.MinimumCoverCount()!=expected.MinimumCoverCount()||
                    !profile.Setup.PositionMm.SequenceEqual(expected.PositionMm)||profile.Setup.CopperEdgeOffsetMm!=expected.CopperEdgeOffsetMm||
                    !expected.MinimumCoveredTags.HasValue||!expected.PositionsMeasured||!expected.CopperOffsetConfirmed)
                    throw new InvalidOperationException("Finish Set up current board before starting hand-length measurements. The old board calibration is retained as a reference.");
            }
            var port=ports.SelectedItem as PortChoice;SerialPorts.Validate(port);
            if(predictions!=null)predictions.Dispose();
            Directory.CreateDirectory(data);predictionPath=Path.Combine(data,"fast-predictions-"+DateTime.UtcNow.ToString("yyyyMMddTHHmmssfff")+".jsonl");
            predictions=new StreamWriter(predictionPath,false,new System.Text.UTF8Encoding(false)){AutoFlush=true};
            engine=new FastEngine(profile,Stopwatch.Frequency);
            var running=new SevenSession(data,port.Name,BoardProfileExport.Antenna(profile),"NA");session=running;
            running.Batch=input=>{var f=engine.Accept(input,running.HardwareSignature);if(f!=null){frame=f;predictions.WriteLine(Json.Write(new{Kind="fast_preview",ReaderSession=running.Id,CalibrationSourceSession=profile.SourceSession,ProfileImport="Recorded calibration; experimental preview, not validated hand-length accuracy",Frame=f}));}};
            frame=null;
        }
        void Mark()
        {
            if(predictions==null||session==null||!session.Connected)return;
            // Runs on UI thread; the dedicated marker file avoids competing writes
            // to the prediction writer owned by the reader thread.
            string path=predictionPath+".labels.jsonl";
            File.AppendAllText(path,Json.Write(new{Kind="operator_marker",KnownCovered=(int)known.Value,At=Stopwatch.GetTimestamp(),Utc=DateTime.UtcNow,ReaderSession=session.Id,Role="Manual confirmation time, not physical onset; not training data"})+Environment.NewLine);
            status.Text="Saved your label: "+known.Value+" covered. Detection is unchanged.";
        }
        public void RenderPreview(FastFrame value){frame=value;Render();}
        void Render()
        {
            temperatureStatus.Text=session==null?"Temperature checked before RF starts; stop 70 C / reconnect <=55 C.":session.ThermalText;
            temperatureStatus.ForeColor=session!=null&&session.TemperatureC>=ReaderThermalPolicy.WarningC?Color.Maroon:Color.FromArgb(40,80,55);
            bool connected=session!=null&&session.Connected;bool busy=session!=null&&!session.Finished&&!connected;
            connect.Text=connected?"Disconnect":"Connect M6e";connect.Enabled=!busy;ports.Enabled=!connected&&!busy;
            refreshPorts.Enabled=!connected&&!busy;boardSetup.Enabled=loadProfile.Enabled=!busy;
            var f=frame;if(f==null)
            {
                publisher.Update(SameHandMapper.Map(null,2,false,session==null?null:session.Id,profile.Setup.LayoutId,calibrationId,Stopwatch.GetTimestamp(),Stopwatch.Frequency));
                bridgeStatus.Text=publisher.Status;
                result.Text="No current estimate. Connect the reader to start.";
                quality.Text=connectionNotice??(session==null?(ports.Items.Cast<PortChoice>().Any(p=>!p.IsBluetooth)?"Choose the M6e serial port. Use Set up current board if the fixture changed.":"M6e USB port not detected. Plug in the reader, then choose Refresh ports."):session.Status);
                timing.Text="";foreach(var summary in summaries)summary.Text="Waiting for live reader data.";
                foreach(DataGridViewRow row in grid.Rows){for(int col=1;col<8;col++)row.Cells[col].Value="—";row.DefaultCellStyle.BackColor=Color.White;}
                return;
            }
            double age=(double)(Stopwatch.GetTimestamp()-f.At)*1000/Stopwatch.Frequency;
            bool stale=session!=null&&(!connected||age>1500);int selected=Math.Max(0,primary.SelectedIndex);
            publisher.Update(SameHandMapper.Map(f,selected,connected,session==null?null:session.Id,profile.Setup.LayoutId,calibrationId,Stopwatch.GetTimestamp(),Stopwatch.Frequency));
            bridgeStatus.Text=publisher.Status;
            var method=f.Methods[selected];
            for(int i=0;i<7;i++)
            {
                var row=grid.Rows[i];row.Cells[1].Value=(f.ReadMask&(1<<i))!=0?"READ":"No report";
                row.Cells[2].Value=(f.ReadAgeMs[i]+Math.Max(0,age)).ToString("0")+" ms";
                row.Cells[3].Value=f.Rssi[i].HasValue?f.Rssi[i].Value.ToString("0"):"—";
                for(int k=0;k<4;k++){double p=f.Methods[k].Covered[i];row.Cells[k+4].Value=stale||f.Quality!=null?"?":p>=.85?"Covered "+p.ToString("P0"):p<=.15?"Open "+(1-p).ToString("P0"):"? "+p.ToString("P0");}
                double selectedP=method.Covered[i];row.DefaultCellStyle.BackColor=stale||f.Quality!=null?Color.FromArgb(237,235,230):selectedP>=.85?Color.FromArgb(248,213,184):selectedP<=.15?Color.FromArgb(213,235,221):Color.FromArgb(249,236,187);
            }
            if(stale){result.Text="Reader data is stale — no current estimate.";quality.Text=session==null?"No active reader.":session.Status;}
            else
            {
                double? mm=HandLength.ApproximateMm(method);
                result.Text=mm.HasValue?string.Format(CultureInfo.InvariantCulture,"Approximate hand length: {0:0.0} in ({1:0} mm)",mm.Value/25.4,mm.Value):HandLength.Display(method);
                quality.Text=f.Quality??HandLength.Detail(method);
            }
            for(int k=0;k<4;k++)summaries[k].Text=f.Methods[k].Name+": "+(stale?"data stale":Range(f.Methods[k]));
            timing.Text="Reader batch: "+f.BatchDurationMs.ToString("0")+" ms  ·  Batch age: "+Math.Max(0,age).ToString("0")+" ms  ·  Model computation: "+f.ProcessingMs.ToString("0.0")+" ms  ·  View refresh: 50 ms. These are not physical movement-to-screen timings.";
            if(session!=null)status.Text=session.Status+"  ·  Raw reads and comparison frames are being saved.";
        }
        static string Range(FastMethod method)
        {
            return HandLength.ApproximateMm(method).HasValue?HandLength.Display(method)+" ("+method.LowMm.Value.ToString("0.00",CultureInfo.InvariantCulture)+"–"+method.HighMm.Value.ToString("0.00",CultureInfo.InvariantCulture)+" mm)":method.Status;
        }
    }
}

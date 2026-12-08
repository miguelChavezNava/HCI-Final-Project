using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows.Forms;

namespace HandPrint
{
    public sealed class BoardSetupForm : Form
    {
        readonly string data;
        readonly ComboBox ports = Combo(185), reference = Combo(340), direction = Combo(260), slot = Combo(140);
        readonly NumericUpDown rfPort = new NumericUpDown { Minimum = 1, Maximum = 8, Value = 2, Width = 45 };
        readonly TextBox layout = new TextBox { Width = 225 };
        readonly CheckBox measured = new CheckBox { AutoSize = true, Text = "All seven centre distances are ruler-measured" };
        readonly CheckBox rowAnchor = new CheckBox { AutoSize = true, Text = "No spare REF: keep Tag 1 uncovered as the reception check" };
        readonly Label coverInstructions = Label(""), checkInstructions = Label("");
        readonly Label temperature=Label("Temperature checked before RF starts; stop 70 C / reconnect <=55 C.");
        readonly CheckBox reposition = new CheckBox { AutoSize = true, Text = "I moved the slider normally and returned to this pattern" };
        readonly NumericUpDown coveredCount = new NumericUpDown { Minimum = 0, Maximum = 7, Width = 50 };
        readonly NumericUpDown maximumCovered = new NumericUpDown { Minimum = 1, Maximum = 7, Value = 6, Width = 50 };
        readonly NumericUpDown minimumCovered = new NumericUpDown { Minimum=0,Maximum=6,Value=0,Width=50 };
        readonly CheckBox minimumConfirmed = new CheckBox { AutoSize=true,Text="Least-covered assembled endpoint confirmed" };
        readonly NumericUpDown copperOffset = new NumericUpDown { Minimum=-100,Maximum=100,DecimalPlaces=1,Width=65 };
        readonly CheckBox offsetConfirmed = new CheckBox { AutoSize=true,Text="Copper-edge offset checked" };
        readonly DataGridView grid = new DataGridView { Dock = DockStyle.Fill, AllowUserToAddRows = false, AllowUserToDeleteRows = false,
            RowHeadersVisible = false, BackgroundColor = Color.White, AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill, SelectionMode = DataGridViewSelectionMode.CellSelect };
        readonly TextBox log = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill, BackColor = Color.FromArgb(250,247,240) };
        readonly Label status = Label("Reader disconnected."), inventory = Label("No inventory yet."), mapping = Label("Register tag 1 at the fingertip end through tag 7 at the wrist end."),
            calibration = Label("Capture both responses using the actual cover."), pattern = Label("No calibrated response yet."),
            instruction = Label("Set the known cover pattern, then record a separate check."), identifyText = Label("Identification helper: record clear, touch ONLY the chosen sticker, then lift and record release."),
            result = Label("Length is not available until positions and RF checks are ready."), verification = Label("Pattern checks: 0 / 8");
        readonly Button connect, refresh, saveOrder, clearCapture, hiddenCapture, verify, measure, idClear, idTouch, idRelease, idUse;
        readonly Button useCalibration;
        public string ExportedProfilePath { get; private set; }
        readonly TabControl tabs = new TabControl { Dock = DockStyle.Fill };
        readonly Timer timer = new Timer { Interval = 300 };
        readonly HashSet<string> discovered = new HashSet<string>(StringComparer.Ordinal);
        readonly Dictionary<int, string> checkedStates = new Dictionary<int, string>();
        RowSetup setup;
        SevenSession session;
        RecordedWindow open, hidden;
        SignalWindow idBefore, idDuring;
        Identification candidate;
        int identificationSlot = -1;
        bool loading, dirty, choicesDirty, uiPending;
        int lastEstimatePattern = -1;
        string lastControlId;
        public sealed class ReaderCommand { public string RequestId,Command,RequestedUtc,ExpectedSessionId; }
        public sealed class ReaderCommandAck { public string RequestId,Command,Message,CompletedUtc;public bool Accepted; }

        public BoardSetupForm(string customData = null)
        {
            data = customData ?? Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "SevenTagData");
            Text = "HandPrint - set up the current board"; Size = new Size(1130, 880); MinimumSize = new Size(1000, 740);
            Font = new Font("Segoe UI", 9.5f); BackColor = Color.FromArgb(245,240,230); StartPosition = FormStartPosition.CenterScreen;
            setup = new RowSetup { LayoutId="current-board-"+DateTime.UtcNow.ToString("yyyyMMdd-HHmmss"), UseRowAnchor=true, PadLengthMm=300, ReportedEdgeGapMm=0, PositionSource="Actual centre distances required; sticker spacing is not assumed" }; string path = Path.Combine(data, "setup.json");
            if (!File.Exists(path)) path = Path.Combine(data, "draft_setup.json");
            if (File.Exists(path)) { try { setup = Json.Read<RowSetup>(File.ReadAllText(path)); } catch (Exception e) { Log("Saved setup could not be loaded: " + e.Message); } }
            direction.Items.AddRange(new object[] { "Cover below, toward wrist", "Cover above, toward fingertips" });
            for (int i = 1; i <= 7; i++) slot.Items.Add(i + (i == 1 ? " - TOP" : i == 7 ? " - BOTTOM" : "")); slot.SelectedIndex = 0;
            connect = Button("Connect", ToggleConnect); refresh = Button("Refresh ports", RefreshPorts);
            saveOrder = Button("Save seven-tag order", SaveOrder);
            clearCapture = Button("Record least-covered endpoint (15 s)", () => StartRecording("open",15));
            hiddenCapture = Button("2. Record all covered (15 s)", () => StartRecording("hidden",15));
            verify = Button("Check this pattern (5 s)", () => StartRecording("verify",5,(int)coveredCount.Value));
            measure = Button("Record length estimate (5 s)", () => StartRecording("measure",5));
            idClear = Button("A. Record clear", BeginIdentify);
            idTouch = Button("B. Record touch", () => CaptureIdentify("identify-touch"));
            idRelease = Button("C. Record release", () => CaptureIdentify("identify-release"));
            idUse = Button("Use candidate ID", UseCandidate);
            useCalibration = Button("Use this calibration in fast live view", ExportCalibration);
            var root = Stack(7); root.Padding = new Padding(16);
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize)); root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.Percent,75)); root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize)); root.RowStyles.Add(new RowStyle(SizeType.Percent,25));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.Controls.Add(new Label { Text = "HandPrint / seven-tag slider", AutoSize = true, Font = new Font("Segoe UI",18,FontStyle.Bold), ForeColor = Color.FromArgb(81,58,41), Margin = new Padding(0,0,0,8) });
            root.Controls.Add(Row(Label("M6e COM"),ports,refresh,Label("RF port"),rfPort,Label("Region: NA / United States"),connect,
                Button("Data folder", () => { Directory.CreateDirectory(data); Process.Start("explorer.exe",data); }),temperature));
            BuildRegistration(); BuildCalibration(); BuildMeasurement(); root.Controls.Add(tabs);
            result.Font = new Font("Segoe UI",13,FontStyle.Bold); root.Controls.Add(result); root.Controls.Add(pattern); root.Controls.Add(log); root.Controls.Add(status); Controls.Add(root);
            grid.CurrentCellDirtyStateChanged += (s,e) => { if (grid.IsCurrentCellDirty) grid.CommitEdit(DataGridViewDataErrorContexts.Commit); };
            grid.CellValueChanged += (s,e) => { if (!loading && e.ColumnIndex >= 0 && (grid.Columns[e.ColumnIndex].Name == "Epc" || grid.Columns[e.ColumnIndex].Name == "Mm")) MarkDirty(); };
            grid.DataError += (s,e) => { e.ThrowException = false; mapping.Text = "Choose a complete ID from the reader list."; };
            layout.TextChanged += (s,e) => { if (!loading) MarkDirty(); };
            direction.SelectedIndexChanged += (s,e) => { if (!loading) MarkDirty(); UpdateInstructions(); };
            reference.SelectedIndexChanged += (s,e) => { if (!loading) MarkDirty(); };
            rowAnchor.CheckedChanged += (s,e) => { if (!loading) MarkDirty(); UpdateInstructions(); };
            maximumCovered.ValueChanged += (s,e) => { if(!loading)MarkDirty();UpdateInstructions(); };
            minimumCovered.ValueChanged += (s,e) => { if(!loading)MarkDirty();UpdateInstructions(); };
            minimumConfirmed.CheckedChanged += (s,e) => { if(!loading)MarkDirty();UpdateInstructions(); };
            measured.CheckedChanged += (s,e) => { if (!loading) MarkDirty(); };
            copperOffset.ValueChanged += (s,e) => { if(!loading)MarkDirty(); };
            offsetConfirmed.CheckedChanged += (s,e) => { if(!loading)MarkDirty(); };
            slot.SelectedIndexChanged += (s,e) => { idBefore = idDuring = null; candidate = null; identificationSlot = -1; };
            coveredCount.ValueChanged += (s,e) => { reposition.Checked = false; UpdateInstructions(); };
            timer.Tick += (s,e) => {ProcessReaderControl();UpdateControls();}; timer.Start();
            FormClosing += HandleClosing;
            LoadSetup();LoadSavedEndpoints(); RefreshPorts(); UpdateInstructions(); UpdateControls();
            Log("Top = fingertip end; bottom = wrist end. Register the seven tag IDs in physical order. Enter the actual centre distances from the wrist line, using mm or a value such as 7.5in. Teach the actual copper cover, then check each supported pattern. Tag 1 stays uncovered as the reception check.");
        }
        void BuildRegistration()
        {
            var page = new TabPage("1. Register top to bottom"); var panel = Stack(7);
            for (int i=0;i<7;i++) panel.RowStyles.Add(new RowStyle(i==1?SizeType.Percent:SizeType.AutoSize,i==1?100:0));
            panel.Controls.Add(Row(Label("Layout"),layout,direction,saveOrder));
            grid.Columns.Add("Slot","Physical position"); grid.Columns[0].ReadOnly=true; grid.Columns[0].FillWeight=120;
            grid.Columns.Add(new DataGridViewComboBoxColumn { Name="Epc",HeaderText="Complete EPC / tag ID",FillWeight=285,DataSource=new[]{""} });
            grid.Columns.Add("Mm","Wrist distance: mm or 7.5in"); grid.Columns[2].FillWeight=150;
            grid.Columns.Add("Reads","Recent reports");grid.Columns[3].ReadOnly=true;
            grid.Columns.Add("Response","Calibrated response");grid.Columns[4].ReadOnly=true;grid.Columns[4].FillWeight=130;
            for(int i=0;i<7;i++) { int r=grid.Rows.Add((i+1)+(i==0?" - TOP":i==6?" - BOTTOM":""),"","","—","Not registered");grid.Rows[r].Height=28; }
            panel.Controls.Add(grid);panel.Controls.Add(Row(Label("Uncovered REF"),reference,measured));
            panel.Controls.Add(Row(rowAnchor));
            panel.Controls.Add(mapping);panel.Controls.Add(Row(Label("Identify sticker"),slot,idClear,idTouch,idRelease,idUse));panel.Controls.Add(identifyText);
            page.Controls.Add(panel);tabs.TabPages.Add(page);
        }
        void BuildCalibration()
        {
            var page=new TabPage("2. Teach the real cover");var panel=Stack(7);
            for(int i=0;i<7;i++)panel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            panel.Controls.Add(Row(Label("Least covered at normal end stop"),minimumCovered,minimumConfirmed));
            panel.Controls.Add(Row(Label("Most covered at normal end stop"),maximumCovered,Button("Save travel limits",SaveOrder)));
            panel.Controls.Add(Label("Keep the tray and antenna fixed. The selected reception-check tag stays uncovered in every recording."));
            panel.Controls.Add(coverInstructions);
            panel.Controls.Add(Row(clearCapture,hiddenCapture));panel.Controls.Add(calibration);
            panel.Controls.Add(Label("The reader learns read/no-read contrast. If a covered tag still reads too often, fix the cover or reception. Acrylic alone is not assumed to block UHF RFID."));
            page.Controls.Add(panel);tabs.TabPages.Add(page);
        }
        void BuildMeasurement()
        {
            var page=new TabPage("3. Check patterns and measure");var panel=Stack(9);
            for(int i=0;i<9;i++)panel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            panel.Controls.Add(Row(Label("Fingertip-to-copper offset (mm)"),copperOffset,offsetConfirmed,Button("Save geometry",SaveOrder)));
            panel.Controls.Add(Label("Use 0 if the copper edge aligns with the fingertip stop; +1 if the copper edge is 1 mm closer to the wrist."));
            panel.Controls.Add(checkInstructions);
            panel.Controls.Add(Row(Label("Known covered count"),coveredCount,reposition,verify));panel.Controls.Add(instruction);
            panel.Controls.Add(verification);panel.Controls.Add(Row(measure,useCalibration));
            panel.Controls.Add(Label("Length uses the boundary between adjacent, ruler-measured tag centres. Its interval is a nominal position bracket, not a validated accuracy/error band."));
            panel.Controls.Add(Label("All-open or all-covered patterns have no bounded length estimate. Change the row or measurement range if the fingertip falls beyond its end stations."));
            page.Controls.Add(panel);tabs.TabPages.Add(page);
        }
        static TableLayoutPanel Stack(int rows) { return new TableLayoutPanel { Dock=DockStyle.Fill,ColumnCount=1,RowCount=rows,Padding=new Padding(4) }; }
        static Label Label(string text) { return new Label { Text=text,AutoSize=true,MaximumSize=new Size(1020,0),Margin=new Padding(3,5,3,5) }; }
        static ComboBox Combo(int width) { return new ComboBox { Width=width,DropDownStyle=ComboBoxStyle.DropDownList }; }
        static FlowLayoutPanel Row(params Control[] controls) { var row=new FlowLayoutPanel { AutoSize=true,Dock=DockStyle.Fill,WrapContents=true,Margin=new Padding(0) };row.Controls.AddRange(controls);return row; }
        Button Button(string text,Action action)
        {
            var b=new Button { Text=text,AutoSize=true,Padding=new Padding(5,3,5,3),Margin=new Padding(3) };
            b.Click+=(s,e)=>{try{action();}catch(Exception error){Log(error.Message);MessageBox.Show(error.Message,"HandPrint",MessageBoxButtons.OK,MessageBoxIcon.Information);}};return b;
        }
        void Log(string text) { log.AppendText(DateTime.Now.ToString("HH:mm:ss")+"  "+text+Environment.NewLine); }
        void Post(Action action) { if(IsDisposed||!IsHandleCreated)return;try{BeginInvoke(action);}catch(InvalidOperationException){} }
        void MarkDirty() { dirty=true;idBefore=idDuring=null;candidate=null;mapping.Text="Order/settings edited. Save the seven-tag setup before calibration.";result.Text="Setup edited; no length reading.";lastEstimatePattern=-1;UpdateControls(); }
        void LoadSetup()
        {
            loading=true;layout.Text=setup.LayoutId;direction.SelectedIndex=setup.Direction=="TowardFingertips"?1:0;measured.Checked=setup.PositionsMeasured;
            rowAnchor.Checked=setup.UseRowAnchor;
            maximumCovered.Value=setup.MaximumCoverCount();
            minimumCovered.Value=setup.MinimumCoverCount();minimumConfirmed.Checked=setup.MinimumCoveredTags.HasValue;
            copperOffset.Value=(decimal)(setup.CopperEdgeOffsetMm??0);offsetConfirmed.Checked=setup.CopperOffsetConfirmed;
            foreach(string id in setup.Epcs.Where(x=>x!=null))discovered.Add(id);if(setup.ReferenceEpc!=null)discovered.Add(setup.ReferenceEpc);
            RefreshChoices();
            for(int i=0;i<7;i++){grid.Rows[i].Cells["Epc"].Value=setup.Epcs[i]??"";grid.Rows[i].Cells["Mm"].Value=setup.PositionMm[i].HasValue?setup.PositionMm[i].Value.ToString("0.###",CultureInfo.InvariantCulture):"";grid.Rows[i].Cells["Response"].Value=setup.Epcs[i]==null?"Not registered":"Not calibrated";}
            reference.SelectedItem=setup.ReferenceEpc??"";loading=false;dirty=false;
            if(setup.Epcs.All(id=>id!=null))mapping.Text="Loaded the seven-tag order. "+(setup.UseRowAnchor?"Keep Tag "+(setup.AnchorIndex()+1)+" uncovered as the reception check.":"Use a separate uncovered REF for calibration.");
        }
        RowSetup ReadDraft()
        {
            grid.EndEdit();var value=new RowSetup { LayoutId=layout.Text.Trim(),Direction=direction.SelectedIndex==1?"TowardFingertips":"TowardWrist",
                ReferenceEpc=rowAnchor.Checked?null:RowSetup.Epc(Convert.ToString(reference.SelectedItem)),UseRowAnchor=rowAnchor.Checked,PositionsMeasured=measured.Checked,
                MaximumCoveredTags=(int)maximumCovered.Value,
                MinimumCoveredTags=minimumConfirmed.Checked?(int?)minimumCovered.Value:null,
                CopperEdgeOffsetMm=offsetConfirmed.Checked?(double?)copperOffset.Value:null,CopperOffsetConfirmed=offsetConfirmed.Checked,
                PadLengthMm=setup.PadLengthMm,ReportedEdgeGapMm=setup.ReportedEdgeGapMm,
                PositionSource=measured.Checked?"Operator-confirmed ruler centre distances from wrist reference":"Unmeasured; no tag spacing assumed" };
            for(int i=0;i<7;i++)
            {
                value.Epcs[i]=RowSetup.Epc(Convert.ToString(grid.Rows[i].Cells["Epc"].Value));
                value.PositionMm[i]=Distances.Parse(Convert.ToString(grid.Rows[i].Cells["Mm"].Value));
            }
            return value;
        }
        void SaveOrder()
        {
            RowSetup next=ReadDraft();next.Validate(false);
            string hardware=session==null?"":session.HardwareSignature;
            if(next.Signature(hardware)!=setup.Signature(hardware))ResetCalibration();
            setup=next;Files.Save(Path.Combine(data,"setup.json"),setup);dirty=false;
            if(open!=null&&open.KnownCoveredCount!=setup.MinimumCoverCount()){open=null;checkedStates.Clear();}
            mapping.Text="Saved 1 (top) through 7 (bottom). "+(setup.PositionsMeasured?"Measured centres saved.":"Centre distances can remain blank while identifying and teaching the tags.");Log(mapping.Text);UpdateControls();
        }
        void ResetCalibration() { open=hidden=null;checkedStates.Clear();idBefore=idDuring=null;candidate=null;uiPending=false;lastEstimatePattern=-1;calibration.Text="Fresh uncovered and covered recordings are required for this session/setup.";result.Text="No calibrated length reading."; }
        void ExportCalibration()
        {
            if(dirty)throw new InvalidOperationException("Save the board setup first.");
            if(session==null||!session.Connected||session.Capturing||uiPending)throw new InvalidOperationException("Finish the reader's current recording first.");
            session.Dispose();if(!session.Finished)throw new InvalidOperationException("Wait for the reader to finish closing, then use the calibration again.");
            var profile=Fast.BoardProfileExport.Build(setup,open,hidden,data,checkedStates.Keys);
            profile.PatternCheckCaptureIds=Enumerable.Range(setup.MinimumCoverCount(),setup.RequiredPatternCount()).Select(n=>checkedStates[n]).ToArray();
            string destination=Path.Combine(data,"Profiles","current-board-"+DateTime.UtcNow.ToString("yyyyMMddTHHmmssfff")+".json");
            Files.Save(destination,profile);ExportedProfilePath=destination;Close();
        }
        void RefreshChoices()
        {
            string selected=Convert.ToString(reference.SelectedItem);bool prior=loading;loading=true;
            string[] ids=new[]{""}.Concat(discovered.OrderBy(x=>x)).ToArray();
            ((DataGridViewComboBoxColumn)grid.Columns["Epc"]).DataSource=ids;
            reference.Items.Clear();reference.Items.AddRange(ids.Cast<object>().ToArray());reference.SelectedItem=selected??"";if(reference.SelectedIndex<0)reference.SelectedIndex=0;loading=prior;choicesDirty=false;
        }
        void LoadSavedEndpoints()
        {
            string folder=Path.Combine(data,"captures");if(!Directory.Exists(folder))return;
            foreach(string path in Directory.GetFiles(folder,"*.json").OrderByDescending(File.GetLastWriteTimeUtc))
            {
                try
                {
                    var saved=Json.Read<RecordedWindow>(File.ReadAllText(path));
                    if(saved.Window==null||saved.Window.Failure!=null||string.IsNullOrEmpty(saved.HardwareSignature)||saved.Signature!=setup.Signature(saved.HardwareSignature))continue;
                    if(hidden==null&&saved.Kind=="hidden"&&saved.KnownCoveredCount==setup.MaximumCoverCount())hidden=saved;
                    if(open==null&&minimumConfirmed.Checked&&saved.Kind=="open"&&saved.KnownCoveredCount==setup.MinimumCoverCount())open=saved;
                }
                catch(Exception error){Log("Skipped unreadable saved endpoint: "+error.Message);}
            }
            if(hidden!=null||open!=null)
            {
                calibration.Text="Saved assembled endpoint recording restored. Reader identity/settings will be checked when reconnected.";
                result.Text="Saved endpoint retained. No hand-length result until the reachable range and geometry are calibrated.";
                Log("Restored saved endpoints: least-covered "+(open==null?"missing":open.Id)+"; most-covered "+(hidden==null?"missing":hidden.Id)+".");
            }
        }
        void RefreshPorts()
        {
            var prior=ports.SelectedItem as PortChoice;var choices=SerialPorts.Available();ports.Items.Clear();ports.Items.AddRange(choices.Cast<object>().ToArray());
            int found=prior==null?-1:Array.FindIndex(choices,p=>p.Name==prior.Name&&!p.IsBluetooth);ports.SelectedIndex=found>=0?found:SerialPorts.Preferred(choices);
        }
        void ProcessReaderControl()
        {
            string requestPath=Path.Combine(data,"reader-control.json"),ackPath=Path.Combine(data,"reader-control-status.json");
            if(!File.Exists(requestPath))return;
            ReaderCommand request;
            try{request=Json.Read<ReaderCommand>(File.ReadAllText(requestPath));}catch(IOException){return;}catch(ArgumentException){return;}catch(InvalidOperationException){return;}
            if(request==null||string.IsNullOrEmpty(request.RequestId)||request.RequestId==lastControlId)return;
            lastControlId=request.RequestId;
            if(File.Exists(ackPath))try{if(Json.Read<ReaderCommandAck>(File.ReadAllText(ackPath)).RequestId==request.RequestId)return;}catch(IOException){}catch(ArgumentException){}
            var ack=new ReaderCommandAck{RequestId=request.RequestId,Command=request.Command,CompletedUtc=DateTime.UtcNow.ToString("O")};
            try
            {
                DateTime requested;if(!DateTime.TryParse(request.RequestedUtc,CultureInfo.InvariantCulture,DateTimeStyles.RoundtripKind,out requested)||Math.Abs((DateTime.UtcNow-requested.ToUniversalTime()).TotalSeconds)>30)
                    throw new InvalidOperationException("Reader command expired. Click the dashboard control again.");
                if(request.Command=="pause")
                {
                    if(session!=null&&!session.Finished)
                    {
                        if(!string.IsNullOrEmpty(request.ExpectedSessionId)&&request.ExpectedSessionId!=session.Id)throw new InvalidOperationException("The reader session changed; retry Pause.");
                        session.Dispose();lastEstimatePattern=-1;result.Text="Reader paused. Saved endpoint recordings retained.";
                    }
                    ack.Accepted=true;ack.Message="Pause requested; check RF status for shutdown confirmation.";
                }
                else if(request.Command=="connect")
                {
                    if(session==null||session.Finished){RefreshPorts();ToggleConnect();}
                    ack.Accepted=true;ack.Message="Connection requested. Temperature is checked before scanning starts.";
                }
                else throw new InvalidOperationException("Unknown reader command.");
            }
            catch(Exception error){ack.Message=error.Message;Log(error.Message);}
            Files.Save(ackPath,ack);
        }
        void ToggleConnect()
        {
            if(session!=null&&session.Connected){session.Dispose();lastEstimatePattern=-1;result.Text="Reader disconnected. Saved endpoint recordings retained.";return;}
            if(session!=null&&!session.Finished)throw new InvalidOperationException("Wait for the previous reader session to finish.");
            var port=ports.SelectedItem as PortChoice;SerialPorts.Validate(port);uiPending=false;lastEstimatePattern=-1;
            session=new SevenSession(data,port.Name,(int)rfPort.Value,"NA");
            session.Live=w=>Post(()=>Live(w));session.Complete=done=>Post(()=>Completed(done));UpdateControls();
        }
        void BeginIdentify()
        {
            identificationSlot=slot.SelectedIndex;idBefore=idDuring=null;candidate=null;CaptureIdentify("identify-clear");
        }
        void CaptureIdentify(string kind)
        {
            if(session==null||!session.Connected)throw new InvalidOperationException("Connect the M6e first.");
            var draft=ReadDraft();session.Capture(new CaptureTicket { Kind=kind,IdentifySlot=identificationSlot,Seconds=5,Setup=draft,Signature=draft.Signature(session.HardwareSignature) });
            uiPending=true;UpdateControls();
        }
        void UseCandidate()
        {
            if(candidate==null||candidate.Candidate==null||identificationSlot<0)throw new InvalidOperationException("No unique candidate is ready.");
            string id=candidate.Candidate;int target=identificationSlot;
            discovered.Add(id);RefreshChoices();grid.Rows[target].Cells["Epc"].Value=id;
            Files.Save(Path.Combine(data,"draft_setup.json"),ReadDraft());Log("Assigned position "+(target+1)+" to "+id+" after the operator's confirmation.");
            candidate=null;idBefore=idDuring=null;
        }
        void StartRecording(string kind,int seconds,int count=-1)
        {
            if(dirty)throw new InvalidOperationException("Save the setup first.");setup.Validate(true);
            if(session==null||!session.Connected)throw new InvalidOperationException("Connect the M6e first.");
            if(kind=="verify"){RowInference.CheckCalibration(setup,open,hidden);if(count<setup.MinimumCoverCount()||count>setup.MaximumCoverCount())throw new InvalidOperationException("This count is outside the configured assembled travel.");if(!reposition.Checked)throw new InvalidOperationException("Move the slider to another normal position, return to this pattern, and confirm the checkbox.");}
            if(kind=="measure"){RowInference.CheckCalibration(setup,open,hidden);setup.ValidateLengthGeometry();if(checkedStates.Count!=setup.RequiredPatternCount())throw new InvalidOperationException("Check every supported cover count with a separate movement first.");}
            if(kind=="open"&&!minimumConfirmed.Checked)throw new InvalidOperationException("Confirm the least-covered count at the normal assembled end stop first. Do not remove the copper or disassemble the slider.");
            if(kind=="open")count=setup.MinimumCoverCount();if(kind=="hidden")count=setup.MaximumCoverCount();
            var ticket=new CaptureTicket { Kind=kind,Seconds=seconds,KnownCoveredCount=count,Setup=setup.Copy(),Signature=setup.Signature(session.HardwareSignature),OperatorConfirmedReposition=kind=="verify"&&reposition.Checked };
            if(kind=="open"){var previousHidden=hidden;ResetCalibration();hidden=previousHidden;}
            if(kind=="hidden"){hidden=null;checkedStates.Clear();}
            result.Text="Recording; no current length result.";lastEstimatePattern=-1;
            reposition.Checked=false;session.Capture(ticket);uiPending=true;UpdateControls();
        }
        void Completed(CaptureDone done)
        {
            uiPending=false;
            Files.Save(Path.Combine(data,"captures",done.Record.Id+".json"),done.Record);
            if(session==null||done.Record.SessionId!=session.Id){Log("Capture from the previous session saved but not applied.");return;}
            if(done.Ticket.Kind.StartsWith("identify-"))
            {
                if(done.Ticket.Kind=="identify-clear"){idBefore=done.Record.Window;identifyText.Text="Now touch ONLY sticker "+(identificationSlot+1)+", then record touch.";}
                else if(done.Ticket.Kind=="identify-touch"){idDuring=done.Record.Window;identifyText.Text="Lift your hand away, then record release.";}
                else
                {
                    var draft=ReadDraft();var skip=draft.Epcs.Where((id,i)=>i!=identificationSlot).Concat(new[]{draft.ReferenceEpc});
                    candidate=RowInference.Identify(idBefore,idDuring,done.Record.Window,skip);identifyText.Text=candidate.Detail;Log(candidate.Detail);
                    Files.Save(Path.Combine(data,"identifications",done.Record.Id+".json"),new { Slot=identificationSlot+1,Result=candidate,Role="Identification only; not coverage calibration" });
                }
                UpdateControls();return;
            }
            if(dirty||done.Record.Signature!=setup.Signature(session.HardwareSignature)){Log("Capture kept in the log; setup changed, so it was not applied.");return;}
            try
            {
                if(done.Ticket.Kind=="open")
                {
                    string q=RowInference.Quality(setup,done.Record.Window,null);if(q!=null)throw new InvalidDataException(q);
                    foreach(string id in setup.Epcs)if(!setup.IsFixedCovered(Array.IndexOf(setup.Epcs,id))&&done.Record.Window.Tag(id).Coverage<.9)throw new InvalidDataException("Least-covered endpoint reception weak for "+RowInference.End(id)+". No calibration applied.");
                    open=done.Record;checkedStates.Clear();
                    if(hidden!=null){RowInference.CheckCalibration(setup,open,hidden);calibration.Text="Both assembled endpoints saved. Check supported counts "+setup.MinimumCoverCount()+" through "+setup.MaximumCoverCount()+" with separate cover movements.";result.Text="Copper calibration saved. Next: check the supported slider positions.";}
                    else {calibration.Text="Least-covered endpoint saved. Record the most-covered assembled end stop.";result.Text="First endpoint saved. Next: record the other end stop.";}
                }
                else if(done.Ticket.Kind=="hidden")
                {
                    if(open!=null)RowInference.CheckCalibration(setup,open,done.Record);hidden=done.Record;checkedStates.Clear();
                    calibration.Text=open==null?"Most-covered endpoint saved. When the assembled slider can move, record its least-covered normal stop. Nothing needs removing.":"Read/no-read contrast passed. Check supported counts "+setup.MinimumCoverCount()+" through "+setup.MaximumCoverCount()+".";
                    result.Text=open==null?"Known endpoint saved. A second reachable slider position is needed for length.":"Copper calibration saved. Next: check the slider positions.";
                }
                else
                {
                    PatternResult p=RowInference.Analyze(setup,open,hidden,done.Record.Window);
                    if(done.Ticket.Kind=="verify")
                    {
                        bool match=p.Status=="Pattern matched"&&p.CoveredCount==done.Ticket.KnownCoveredCount&&done.Ticket.OperatorConfirmedReposition;
                        if(match)checkedStates[done.Ticket.KnownCoveredCount]=done.Record.Id;else checkedStates.Remove(done.Ticket.KnownCoveredCount);
                        Log("Known count "+done.Ticket.KnownCoveredCount+": "+(match?"matched":"did not match")+". "+p.Detail);
                        Files.Save(Path.Combine(data,"checks",done.Record.Id+".json"),new { Match=match,Known=done.Ticket.KnownCoveredCount,Result=p,CaptureId=done.Record.Id });
                    }
                    else
                    {
                        string text=p.MidpointMm.HasValue?string.Format(CultureInfo.InvariantCulture,"Approximate length: {0:0.0}–{1:0.0} in ({2:0}–{3:0} mm); midpoint {4:0.0} in.",p.LowMm/25.4,p.HighMm/25.4,p.LowMm,p.HighMm,p.MidpointMm/25.4):"No bounded length estimate. "+p.Detail;
                        result.Text=text;lastEstimatePattern=p.CoveredCount;Log(text);
                        Files.Save(Path.Combine(data,"measurements",done.Record.Id+".json"),new { Result=p,Capture=done.Record,CheckCaptureIds=checkedStates,Status="Experimental station bracket; hand-length accuracy not validated" });
                    }
                }
                Log(done.Ticket.Kind+" saved: "+done.Record.Id);
            }
            catch(Exception e){Log(e.Message);calibration.Text=e.Message;result.Text="Uncertain; no length reading.";}
            UpdateControls();
        }
        void Live(SignalWindow window)
        {
            if(session!=null&&!string.IsNullOrEmpty(session.HardwareSignature)&&((open!=null&&open.HardwareSignature!=session.HardwareSignature)||(hidden!=null&&hidden.HardwareSignature!=session.HardwareSignature)))
            {ResetCalibration();Log("Reader settings changed; saved endpoints retained on disk but fresh matching captures are required.");}
            foreach(string id in window.Tags.Keys)choicesDirty|=discovered.Add(id);
            if(choicesDirty&&!grid.IsCurrentCellInEditMode&&!reference.DroppedDown)RefreshChoices();
            inventory.Text=window.Tags.Count+" IDs reported in the last five seconds.";
            PatternResult p=null;if(!dirty&&open!=null&&hidden!=null)p=RowInference.Analyze(setup,open,hidden,window);
            for(int i=0;i<7;i++)
            {
                string id=Convert.ToString(grid.Rows[i].Cells["Epc"].Value);var value=window.Tag(id);
                grid.Rows[i].Cells["Reads"].Value=id.Length==0?"—":value.Records==0?"No recent read":value.Records+" reports";
                string state=p!=null&&p.Tags!=null?p.Tags[i].State:id.Length==0?"Not registered":"Not calibrated";
                grid.Rows[i].Cells["Response"].Value=state;
            }
            pattern.Text=p==null?inventory.Text:p.Status+": "+p.Detail;
            if(lastEstimatePattern>=0&&(p==null||p.Status!="Pattern matched"||p.CoveredCount!=lastEstimatePattern))
            {result.Text="Current response changed/uncertain. Record again; prior result remains in the log.";lastEstimatePattern=-1;}
        }
        void UpdateInstructions()
        {
            string dir=direction.SelectedIndex==1?"TowardFingertips":"TowardWrist";int n=(int)coveredCount.Value;
            int anchor=dir=="TowardWrist"?1:7;maximumCovered.Maximum=rowAnchor.Checked?6:7;int maximum=(int)maximumCovered.Value;
            minimumCovered.Maximum=maximum;coveredCount.Minimum=(int)minimumCovered.Value;coveredCount.Maximum=maximum;n=(int)coveredCount.Value;
            rowAnchor.Text="No spare REF: keep Tag "+anchor+" uncovered as the reception check";
            string maximumTags=string.Join(", ",Enumerable.Range(0,7).Where(i=>RowInference.Mask(dir,maximum)[i]).Select(i=>(i+1).ToString()));
            hiddenCapture.Text="Record "+maximum+" covered (15 s)";
            clearCapture.Text=minimumConfirmed.Checked?"Record least-covered endpoint ("+minimumCovered.Value+", 15 s)":"Record least-covered endpoint (15 s)";
            coverInstructions.Text=minimumConfirmed.Checked?"Keep the assembly intact. Record its two normal end stops, in either order: least covered ("+minimumCovered.Value+") and most covered ("+maximum+", tags "+maximumTags+"). A single fixed position cannot distinguish lengths.":"Keep the assembly intact. The most-covered endpoint is "+maximum+" (tags "+maximumTags+"). The other normal end stop is not confirmed yet. When the slider can move, set its actual least-covered count and confirm it. Do not remove the copper.";
            checkInstructions.Text=minimumConfirmed.Checked?"Check supported counts "+minimumCovered.Value+" through "+maximum+" using separate normal slider movements. No all-clear state is required when it is outside the assembled travel.":"Pattern checks are waiting for a second reachable assembled position. Keep the assembly intact.";
            bool[] mask=RowInference.Mask(dir,n);
            string covered=string.Join(", ",Enumerable.Range(0,7).Where(i=>mask[i]).Select(i=>(i+1).ToString()));
            string checkTag=rowAnchor.Checked?"Tag "+anchor+" (reception check)":"REF";
            instruction.Text=n==0?"Leave all seven uncovered; "+checkTag+" remains uncovered.":"Cover positions "+covered+". Leave all remaining positions and "+checkTag+" uncovered.";
            if(!minimumConfirmed.Checked)instruction.Text="No movement test requested while the slider is fixed. The saved four-covered endpoint is retained.";
        }
        void UpdateControls()
        {
            bool connected=session!=null&&session.Connected;bool idle=connected&&!session.Capturing&&!uiPending;
            bool busy=uiPending||(session!=null&&!session.Finished&&(session.Starting||session.Capturing||(!session.Connected)));
            connect.Text=connected?"Disconnect":"Connect / check temp";connect.Enabled=!busy;ports.Enabled=rfPort.Enabled=refresh.Enabled=!connected&&!busy;
            grid.ReadOnly=busy;layout.Enabled=direction.Enabled=reference.Enabled=measured.Enabled=slot.Enabled=copperOffset.Enabled=offsetConfirmed.Enabled=!busy;
            rowAnchor.Enabled=maximumCovered.Enabled=minimumCovered.Enabled=minimumConfirmed.Enabled=!busy;reference.Enabled=!busy&&!rowAnchor.Checked;
            saveOrder.Enabled=!busy;idClear.Enabled=idle;idTouch.Enabled=idle&&idBefore!=null;idRelease.Enabled=idle&&idBefore!=null&&idDuring!=null;idUse.Enabled=idle&&candidate!=null&&candidate.Candidate!=null;
            clearCapture.Enabled=idle&&!dirty&&minimumConfirmed.Checked;hiddenCapture.Enabled=idle&&!dirty;verify.Enabled=idle&&!dirty&&open!=null&&hidden!=null&&reposition.Checked;
            measure.Enabled=idle&&!dirty&&hidden!=null&&checkedStates.Count==setup.RequiredPatternCount()&&setup.PositionsMeasured&&setup.CopperOffsetConfirmed;
            useCalibration.Enabled=measure.Enabled&&setup.UseRowAnchor&&setup.Direction=="TowardWrist";
            coveredCount.Enabled=reposition.Enabled=!busy&&minimumConfirmed.Checked;
            verification.Text=minimumConfirmed.Checked?"Pattern checks: "+checkedStates.Count+" / "+setup.RequiredPatternCount()+". Still needed: "+string.Join(", ",Enumerable.Range(setup.MinimumCoverCount(),setup.RequiredPatternCount()).Where(n=>!checkedStates.ContainsKey(n))):"Pattern checks pending: the second assembled end stop is not confirmed.";
            status.Text=session==null?"Disconnected. Choose the M6e USB serial port. US radio region: NA.":session.Status;
            temperature.Text=session==null?"Temperature checked before RF starts; stop 70 C / reconnect <=55 C.":session.ThermalText;
            temperature.ForeColor=session!=null&&session.TemperatureC>=ReaderThermalPolicy.WarningC?Color.Maroon:Color.FromArgb(40,80,55);
        }
        void HandleClosing(object sender,FormClosingEventArgs e)
        {
            if(session!=null&&!session.Finished){session.Dispose();if(!session.Finished){e.Cancel=true;return;}}
            timer.Stop();
        }
    }
}

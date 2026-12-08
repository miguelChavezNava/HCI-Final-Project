using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
namespace HandPrint.Fast
{
    public static class Program
    {
        [STAThread] public static int Main(string[] args)
        {
            try
            {
                string profile=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"recorded-profile.json");
                if(args.Length==2&&args[0]=="--bridge-self-test"){SameHandBridgeTests.Run(args[1]);return 0;}
                if(args.Length==2&&args[0]=="--list-ports"){Files.Save(args[1],SerialPorts.Available());return 0;}
                if(args.Length==2&&args[0]=="--board-setup-self-test"){BoardProfileTests.Run(profile,args[1]);return 0;}
                if(args.Length==2&&args[0]=="--limited-travel-self-test"){LimitedTravelTests.Run(profile,args[1]);return 0;}
                if(args.Length==2&&args[0]=="--thermal-self-test"){ThermalPolicyTests.Run(args[1]);return 0;}
                if(args.Length==3&&args[0]=="--temperature-check")
                {
                    using(var source=new PulleyController.MercurySource(new System.Collections.Concurrent.BlockingCollection<PulleyController.Input>(100)))
                    {source.Connect("tmr:///"+args[1],temperatureOnly:true);if(!ReaderThermalPolicy.Valid(source.TemperatureC))throw new IOException("Reader temperature unavailable.");
                    Files.Save(args[2],new{TemperatureC=source.TemperatureC,RfStarted=false,SettingsChanged=false,CheckedUtc=DateTime.UtcNow.ToString("O"),RestartAllowed=source.TemperatureC<=ReaderThermalPolicy.RestartC});}return 0;
                }
                if(args.Length==3&&args[0]=="--bridge-network-test"){SameHandBridgeTests.Network(args[1],args[2]);return 0;}
                if(args.Length==2&&args[0]=="--self-test"){FastTests.Run(profile,args[1]);return 0;}
                if(args.Length==2&&args[0]=="--replay"){Replay.Run(profile,Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"held-out-replay.json"),args[1]);return 0;}
                Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
                if(args.Length==2&&args[0]=="--render-setup")
                {
                    Directory.CreateDirectory(args[1]);
                    using(var setup=new BoardSetupForm(Path.Combine(args[1],"preview-setup-data")))
                    {
                        setup.ShowInTaskbar=false;setup.StartPosition=FormStartPosition.Manual;setup.Location=new Point(-20000,-20000);setup.Show();Application.DoEvents();
                        var tabs=(TabControl)typeof(BoardSetupForm).GetField("tabs",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance).GetValue(setup);
                        for(int i=0;i<3;i++){tabs.SelectedIndex=i;Application.DoEvents();setup.PerformLayout();using(var bitmap=new Bitmap(setup.Width,setup.Height)){setup.DrawToBitmap(bitmap,new Rectangle(Point.Empty,setup.Size));bitmap.Save(Path.Combine(args[1],"BoardSetup-"+(i+1)+".png"));}}
                        setup.Close();return 0;
                    }
                }
                bool render=args.Length==2&&args[0]=="--render-ui";
                using(var form=new FastForm(profile,render?Path.Combine(args[1],"preview-data"):Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"FastData"),!render))
                {
                    if(args.Length==1&&args[0]=="--setup-board")form.Shown+=(s,e)=>form.BeginInvoke(new Action(form.OpenBoardSetup));
                    if(args.Length==2&&args[0]=="--render-ui")
                    {
                        Directory.CreateDirectory(args[1]);form.ShowInTaskbar=false;form.StartPosition=FormStartPosition.Manual;form.Location=new Point(-20000,-20000);
                        form.Show();Application.DoEvents();
                        var p=Json.Read<FastProfile>(File.ReadAllText(profile));var engine=new FastEngine(p,Stopwatch.Frequency);long now=Stopwatch.GetTimestamp();
                        for(int i=0;i<30;i++)engine.Accept(FastTests.Batch(p,now-(29-i)*Stopwatch.Frequency/4,i<15?127:15),p.Open.HardwareSignature);
                        form.RenderPreview(engine.Latest);Application.DoEvents();form.PerformLayout();
                        using(var bitmap=new Bitmap(form.Width,form.Height)){form.DrawToBitmap(bitmap,new Rectangle(Point.Empty,form.Size));bitmap.Save(Path.Combine(args[1],"FastLive.png"));}
                        form.Close();return 0;
                    }
                    Application.Run(form);
                }
                return 0;
            }
            catch(Exception e)
            {
                if(args.Length>1)File.WriteAllText(args[args.Length-1]+".failure.txt",e.ToString());else MessageBox.Show(e.Message,"HandPrint fast live");
                return 1;
            }
        }
    }
}

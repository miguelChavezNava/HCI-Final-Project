using System;
using System.Collections.Generic;
using System.IO.Ports;
using System.Linq;
using Microsoft.Win32;

namespace HandPrint
{
    public sealed class PortChoice
    {
        public string Name, Transport;
        public bool IsUsb, IsBluetooth;
        public override string ToString() { return Name + " (" + Transport + ")"; }
    }

    public static class SerialPorts
    {
        public static PortChoice Describe(string name, string device)
        {
            string identity = device ?? "";
            bool bluetooth = identity.IndexOf("Bth", StringComparison.OrdinalIgnoreCase) >= 0 || identity.IndexOf("Bluetooth", StringComparison.OrdinalIgnoreCase) >= 0;
            bool usb = !bluetooth && identity.IndexOf("USB", StringComparison.OrdinalIgnoreCase) >= 0;
            return new PortChoice { Name = name, IsBluetooth = bluetooth, IsUsb = usb, Transport = bluetooth ? "Bluetooth" : usb ? "USB serial" : "serial port" };
        }
        public static PortChoice[] Available()
        {
            var devices = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DEVICEMAP\SERIALCOMM"))
                    if (key != null)
                        foreach (string value in key.GetValueNames())
                        {
                            string port = Convert.ToString(key.GetValue(value));
                            if (!string.IsNullOrEmpty(port)) devices[port] = value;
                        }
            }
            catch (UnauthorizedAccessException) { }
            catch (System.Security.SecurityException) { }
            return SerialPort.GetPortNames().OrderBy(name => name).Select(name => Describe(name, devices.ContainsKey(name) ? devices[name] : "")).ToArray();
        }
        public static int Preferred(PortChoice[] ports)
        {
            int[] usb = ports.Select((port, index) => new { port, index }).Where(item => item.port.IsUsb).Select(item => item.index).ToArray();
            return usb.Length == 1 ? usb[0] : -1;
        }
        public static void Validate(PortChoice port)
        {
            if (port == null) throw new InvalidOperationException("Select the USB serial port connected to the M6e. Use Refresh ports after plugging it in.");
            if (port.IsBluetooth) throw new InvalidOperationException(port.Name + " is a Bluetooth port. Select the USB serial port connected to the M6e.");
        }
    }
}

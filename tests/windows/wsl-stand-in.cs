// TEST FIXTURE: stands in for wsl.exe on a Windows computer without WSL (tests/windows/back-to-work.mjs).
// It hands its arguments and its pipes to a listener that runs the command in a real Linux, reached at
// 127.0.0.1:<port> through the test's own tunnel. ORCH_TEST_WSL is "<port>:<word>"; the word is made for one run.
using System;
using System.Net.Sockets;
using System.Text;
using System.Threading;

class Wsl {
  static int Main(string[] args) {
    string[] to = (Environment.GetEnvironmentVariable("ORCH_TEST_WSL") ?? "0:").Split(':');
    TcpClient c;
    try { c = new TcpClient("127.0.0.1", int.Parse(to[0])); }
    catch (Exception e) { Console.Error.WriteLine("The stand-in for WSL is not up yet: " + e.Message); return 1; }
    NetworkStream net = c.GetStream();
    byte[] head = Encoding.UTF8.GetBytes(to[1] + "\t" + string.Join("\t", args) + "\n");
    net.Write(head, 0, head.Length);
    if (net.ReadByte() != 'k') { Console.Error.WriteLine("The stand-in for WSL did not start."); return 1; }
    Thread t = new Thread(() => {
      try {
        System.IO.Stream i = Console.OpenStandardInput();
        byte[] b = new byte[65536]; int n;
        while ((n = i.Read(b, 0, b.Length)) > 0) net.Write(b, 0, n);
        c.Client.Shutdown(SocketShutdown.Send);
      } catch (Exception) { }
    });
    t.IsBackground = true; t.Start();
    try {
      System.IO.Stream o = Console.OpenStandardOutput();
      byte[] b = new byte[65536]; int n;
      while ((n = net.Read(b, 0, b.Length)) > 0) { o.Write(b, 0, n); o.Flush(); }
    } catch (Exception) { }
    return 0;
  }
}

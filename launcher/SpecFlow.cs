using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("SpecFlow 研发工作台")]
[assembly: AssemblyProduct("SpecFlow")]
[assembly: AssemblyVersion("0.7.0.0")]

static class Program
{
    static string Home, Cfg, LogDir;
    static bool Quiet;
    static int Port = 42731;

    static void Say(string text, bool error)
    {
        try
        {
            Directory.CreateDirectory(LogDir);
            File.AppendAllText(Path.Combine(LogDir, "launcher.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + text + "\r\n", new UTF8Encoding(false));
        }
        catch { }
        if (!Quiet) MessageBox.Show(text, "SpecFlow", MessageBoxButtons.OK, error ? MessageBoxIcon.Error : MessageBoxIcon.Information);
    }

    static string Setting(string key)
    {
        try
        {
            if (!File.Exists(Cfg)) return null;
            Match m = Regex.Match(File.ReadAllText(Cfg, Encoding.UTF8), "\"" + key + "\"\\s*:\\s*(\"([^\"]*)\"|[A-Za-z0-9]+)");
            if (!m.Success) return null;
            return m.Groups[2].Success ? m.Groups[2].Value.Replace("\\\\", "\\") : m.Groups[1].Value;
        }
        catch { return null; }
    }

    static string FindInPath(string name)
    {
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in path.Split(Path.PathSeparator))
        {
            try
            {
                string d = dir.Trim().Trim('"');
                if (d.Length == 0) continue;
                string file = Path.Combine(d, name);
                if (File.Exists(file)) return file;
            }
            catch { }
        }
        return null;
    }

    static string Run(string file, string args, int timeoutMs)
    {
        ProcessStartInfo psi = new ProcessStartInfo(file, args);
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;
        psi.EnvironmentVariables["SPECFLOW_HOME"] = Home;
        using (Process p = Process.Start(psi))
        {
            string err = null;
            Thread t = new Thread(delegate() { err = p.StandardError.ReadToEnd(); });
            t.Start();
            string output = p.StandardOutput.ReadToEnd();
            if (!p.WaitForExit(timeoutMs)) { try { p.Kill(); } catch { } }
            t.Join(2000);
            return output + (string.IsNullOrEmpty(err) ? "" : err);
        }
    }

    static string FindNode()
    {
        string custom = Setting("nodePath");
        if (!string.IsNullOrEmpty(custom) && File.Exists(custom)) return custom;
        return FindInPath("node.exe");
    }

    static bool Check(out string node, out string git)
    {
        node = FindNode();
        git = FindInPath("git.exe");
        string custom = Setting("gitPath");
        if (!string.IsNullOrEmpty(custom) && File.Exists(custom)) git = custom;
        if (node == null)
        {
            Say("未检测到 Node.js。\r\n\r\nSpecFlow 需要系统已安装 Node.js 22 或更高版本，并且 node 在 PATH 中。\r\n请从 https://nodejs.org 安装 LTS 版本（或向管理员索取内网安装包），安装后重新运行 SpecFlow.exe。", true);
            return false;
        }
        try
        {
            Match m = Regex.Match(Run(node, "--version", 10000), "v(\\d+)\\.");
            if (!m.Success || int.Parse(m.Groups[1].Value) < 22)
            {
                Say("Node.js 版本过低（" + (m.Success ? "v" + m.Groups[1].Value : "未知") + "）。\r\n\r\nSpecFlow 需要 Node.js 22 或更高版本，请升级后重新运行。\r\n检测到的路径：" + node, true);
                return false;
            }
        }
        catch (Exception e)
        {
            Say("无法运行 node：" + e.Message + "\r\n路径：" + node, true);
            return false;
        }
        if (git == null)
        {
            Say("未检测到 Git。\r\n\r\nSpecFlow 使用系统 Git 管理规格仓，并复用你的 ~/.ssh 登录状态。\r\n请从 https://git-scm.com/download/win 安装 Git for Windows（或向管理员索取内网安装包），确认 git 在 PATH 中后重新运行。", true);
            return false;
        }
        return true;
    }

    static string Base { get { return "http://127.0.0.1:" + Port; } }

    static bool IsService()
    {
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(Base + "/");
            req.Proxy = null;
            req.Timeout = 2000;
            req.ReadWriteTimeout = 20000;
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            using (StreamReader r = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                return r.ReadToEnd().Contains("SpecFlow");
        }
        catch { return false; }
    }

    static bool WaitReady(Process proc, int seconds)
    {
        DateTime end = DateTime.Now.AddSeconds(seconds);
        while (DateTime.Now < end)
        {
            if (IsService()) return true;
            if (proc != null && proc.HasExited) { Thread.Sleep(300); return IsService(); }
            Thread.Sleep(300);
        }
        return false;
    }

    static Process Start(string node)
    {
        string appDir = Path.Combine(Home, "app");
        string server = Path.Combine(appDir, "server.mjs");
        if (!File.Exists(server)) { appDir = Home; server = Path.Combine(Home, "server.mjs"); }
        if (!File.Exists(server)) { Say("安装不完整：找不到 app\\server.mjs。请完整解压发布包后再运行。", true); return null; }
        Directory.CreateDirectory(LogDir);
        string log = Path.Combine(LogDir, "specflow.log");
        try { if (File.Exists(log) && new FileInfo(log).Length > 2 * 1024 * 1024) File.Delete(log); } catch { }
        File.AppendAllText(log, "\r\n=== " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " 启动 SpecFlow ===\r\n", new UTF8Encoding(false));
        ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/d /s /c \"\"" + node + "\" \"" + server + "\" >> \"" + log + "\" 2>&1\"");
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        psi.WorkingDirectory = appDir;
        psi.EnvironmentVariables["SPECFLOW_HOME"] = Home;
        return Process.Start(psi);
    }

    static string Browser(string exe, string reg)
    {
        string[] roots = new string[] { Environment.GetEnvironmentVariable("ProgramFiles"), Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("LocalAppData") };
        foreach (RegistryHive hive in new RegistryHive[] { RegistryHive.LocalMachine, RegistryHive.CurrentUser })
        {
            foreach (RegistryView view in new RegistryView[] { RegistryView.Registry64, RegistryView.Registry32 })
            {
                try
                {
                    using (RegistryKey b = RegistryKey.OpenBaseKey(hive, view))
                    using (RegistryKey k = b.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe))
                    {
                        if (k == null) continue;
                        string v = k.GetValue(null) as string;
                        if (!string.IsNullOrEmpty(v) && File.Exists(v)) return v;
                    }
                }
                catch { }
            }
        }
        foreach (string r in roots)
        {
            if (string.IsNullOrEmpty(r)) continue;
            string p = Path.Combine(r, reg);
            if (File.Exists(p)) return p;
        }
        return FindInPath(exe);
    }

    static void Open()
    {
        string url = Base + "/";
        string[][] candidates = new string[][] {
            new string[] { "msedge.exe", @"Microsoft\Edge\Application\msedge.exe" },
            new string[] { "chrome.exe", @"Google\Chrome\Application\chrome.exe" }
        };
        foreach (string[] c in candidates)
        {
            string exe = Browser(c[0], c[1]);
            if (exe == null) continue;
            try { Process.Start(new ProcessStartInfo(exe, "--app=" + url) { UseShellExecute = false }); return; }
            catch { }
        }
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception e) { Say("无法打开浏览器，请手动访问 " + url + "\r\n" + e.Message, true); }
    }

    static int Stop()
    {
        if (!IsService()) { Say("端口 " + Port + " 上没有运行中的 SpecFlow。", false); return 0; }
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(Base + "/api");
            req.Proxy = null;
            req.Method = "POST";
            req.Timeout = 5000;
            req.ContentType = "application/json";
            req.Headers["Origin"] = Base;
            req.Headers["X-SpecFlow"] = "1";
            byte[] body = Encoding.UTF8.GetBytes("{\"action\":\"quit\",\"data\":{}}");
            using (Stream s = req.GetRequestStream()) s.Write(body, 0, body.Length);
            using (req.GetResponse()) { }
        }
        catch (Exception e) { Say("停止请求失败：" + e.Message, true); return 1; }
        for (int i = 0; i < 30; i++)
        {
            if (!IsService()) { Say("SpecFlow 已停止（端口 " + Port + "）。", false); return 0; }
            Thread.Sleep(200);
        }
        Say("已发送停止请求，但服务仍在响应。", true);
        return 1;
    }

    static int Doctor()
    {
        string node = FindNode();
        if (node == null) { Say("未检测到 Node.js 22+，无法运行自检。请先安装后重试。", true); return 1; }
        string cli = Path.Combine(Home, "app", "cli.mjs");
        if (!File.Exists(cli)) cli = Path.Combine(Home, "cli.mjs");
        string text = Run(node, "\"" + cli + "\" doctor", 60000);
        Directory.CreateDirectory(LogDir);
        string file = Path.Combine(LogDir, "doctor.txt");
        File.WriteAllText(file, text, new UTF8Encoding(true));
        if (!Quiet) try { Process.Start("notepad.exe", "\"" + file + "\""); } catch { }
        return 0;
    }

    [STAThread]
    static int Main(string[] args)
    {
        Home = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        Cfg = Path.Combine(Home, "config.json");
        LogDir = Path.Combine(Home, "logs");
        bool stop = false, doctor = false, noOpen = false;
        foreach (string a in args)
        {
            if (a == "--stop") stop = true;
            else if (a == "--doctor") doctor = true;
            else if (a == "--quiet") Quiet = true;
            else if (a == "--no-open") noOpen = true;
        }
        string p = Setting("port");
        int n;
        if (p != null && int.TryParse(p, out n) && n > 0 && n < 65536) Port = n;
        string env = Environment.GetEnvironmentVariable("SPECFLOW_PORT");
        if (!string.IsNullOrEmpty(env) && int.TryParse(env, out n) && n > 0 && n < 65536) Port = n;

        if (stop) return Stop();
        if (doctor) return Doctor();

        string node, git;
        if (IsService())
        {
            if (!noOpen) Open();
            return 0;
        }
        if (!Check(out node, out git)) return 1;
        Process proc = Start(node);
        if (proc == null) return 1;
        if (!WaitReady(proc, 30))
        {
            Say("SpecFlow 启动失败或超时。\r\n\r\n端口：" + Port + "（可能被其他程序占用）\r\n请查看日志：" + Path.Combine(LogDir, "specflow.log") + "\r\n也可运行 SpecFlow.exe --doctor 做环境自检。", true);
            return 1;
        }
        if (!noOpen) Open();
        return 0;
    }
}

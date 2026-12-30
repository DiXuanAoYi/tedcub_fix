using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace TedcubWindowsShell
{
    internal sealed partial class TedcubMainForm
    {
        private string _lastPickedFolderDir = "";

        private string ShowModernFolderDialog(string title, string initialDir)
        {
            try
            {
                using (OpenFileDialog dlg = new OpenFileDialog())
                {
                    dlg.Title = title;
                    dlg.Filter = "Folders|\n";
                    dlg.AddExtension = false;
                    dlg.CheckFileExists = false;
                    dlg.DereferenceLinks = true;
                    dlg.Multiselect = false;
                    dlg.RestoreDirectory = true;
                    string startDir = !string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir)
                        ? initialDir
                        : (!string.IsNullOrEmpty(_lastPickedFolderDir) && Directory.Exists(_lastPickedFolderDir)
                            ? _lastPickedFolderDir
                            : "");
                    if (!string.IsNullOrEmpty(startDir))
                    {
                        dlg.InitialDirectory = startDir;
                    }

                    System.Reflection.BindingFlags flags =
                        System.Reflection.BindingFlags.Instance |
                        System.Reflection.BindingFlags.Public |
                        System.Reflection.BindingFlags.NonPublic;
                    Type fileDialogType = typeof(FileDialog);
                    Type openDialogType = typeof(OpenFileDialog);
                    System.Reflection.Assembly wfAsm = fileDialogType.Assembly;
                    Type iFileDialogType = wfAsm.GetType("System.Windows.Forms.FileDialogNative+IFileDialog");
                    Type eventsType = wfAsm.GetType("System.Windows.Forms.FileDialog+VistaDialogEvents");
                    Type fosType = wfAsm.GetType("System.Windows.Forms.FileDialogNative+FOS");

                    if (iFileDialogType != null && eventsType != null && fosType != null)
                    {
                        System.Reflection.MethodInfo createVista = openDialogType.GetMethod("CreateVistaDialog", flags);
                        System.Reflection.MethodInfo onBefore = fileDialogType.GetMethod("OnBeforeVistaDialog", flags);
                        System.Reflection.MethodInfo getOptions = fileDialogType.GetMethod("GetOptions", flags);
                        System.Reflection.MethodInfo setOptions = iFileDialogType.GetMethod("SetOptions", flags);
                        System.Reflection.MethodInfo setOkLabel = iFileDialogType.GetMethod("SetOkButtonLabel", flags);
                        System.Reflection.MethodInfo setFileNameLabel = iFileDialogType.GetMethod("SetFileNameLabel", flags);
                        System.Reflection.MethodInfo advise = iFileDialogType.GetMethod("Advise", flags);
                        System.Reflection.MethodInfo unadvise = iFileDialogType.GetMethod("Unadvise", flags);
                        System.Reflection.MethodInfo show = iFileDialogType.GetMethod("Show", flags);
                        System.Reflection.ConstructorInfo eventsCtor = eventsType.GetConstructor(flags, null, new Type[] { fileDialogType }, null);

                        if (createVista != null && onBefore != null && getOptions != null &&
                            setOptions != null && advise != null && unadvise != null && show != null && eventsCtor != null)
                        {
                            object vistaDialog = createVista.Invoke(dlg, null);
                            onBefore.Invoke(dlg, new object[] { vistaDialog });
                            uint currentOpts = Convert.ToUInt32(getOptions.Invoke(dlg, null));
                            uint fosPickFolders = Convert.ToUInt32(Enum.Parse(fosType, "FOS_PICKFOLDERS"));
                            object mergedOpts = Enum.ToObject(fosType, currentOpts | fosPickFolders);
                            setOptions.Invoke(vistaDialog, new object[] { mergedOpts });
                            try { if (setOkLabel != null) setOkLabel.Invoke(vistaDialog, new object[] { "选择文件夹" }); } catch { }
                            try { if (setFileNameLabel != null) setFileNameLabel.Invoke(vistaDialog, new object[] { "文件夹:" }); } catch { }

                            object eventsObj = eventsCtor.Invoke(new object[] { dlg });
                            object[] adviseArgs = new object[] { eventsObj, 0u };
                            advise.Invoke(vistaDialog, adviseArgs);
                            uint cookie = (uint)adviseArgs[1];
                            try
                            {
                                int hr = (int)show.Invoke(vistaDialog, new object[] { this.Handle });
                                if (hr == 0 && !string.IsNullOrEmpty(dlg.FileName))
                                {
                                    _lastPickedFolderDir = dlg.FileName;
                                    return dlg.FileName;
                                }
                                return null;
                            }
                            finally
                            {
                                try { unadvise.Invoke(vistaDialog, new object[] { cookie }); } catch { }
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                LogShell("ShowModernFolderDialog fallback: " + ex.Message);
            }

            using (FolderBrowserDialog fallback = new FolderBrowserDialog())
            {
                fallback.Description = title;
                fallback.ShowNewFolderButton = true;
                if (!string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir))
                {
                    fallback.SelectedPath = initialDir;
                }
                DialogResult res = fallback.ShowDialog(this);
                if (res == DialogResult.OK && !string.IsNullOrEmpty(fallback.SelectedPath))
                {
                    _lastPickedFolderDir = fallback.SelectedPath;
                    return fallback.SelectedPath;
                }
                return null;
            }
        }

        private void TerminateSpawnedServer()
        {
            Process proc = _spawnedServer;
            _spawnedServer = null;
            if (_serverJobHandle != IntPtr.Zero)
            {
                try { NativeMethods.CloseHandle(_serverJobHandle); } catch { }
                _serverJobHandle = IntPtr.Zero;
            }
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    ProcessStartInfo psi = new ProcessStartInfo("taskkill", "/PID " + proc.Id + " /T /F");
                    psi.CreateNoWindow = true;
                    psi.UseShellExecute = false;
                    using (Process tk = Process.Start(psi))
                    {
                        if (tk != null) tk.WaitForExit(3000);
                    }
                }
            }
            catch
            {
                try { if (!proc.HasExited) proc.Kill(); } catch { }
            }
            finally
            {
                try { proc.Dispose(); } catch { }
            }
        }
    }
}

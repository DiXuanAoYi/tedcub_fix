using System;
using System.Collections.Generic;
using System.Drawing;
using System.Text;

namespace TedcubWindowsShell
{
    internal sealed partial class TedcubMainForm
    {
        private void ApplyHostPanelCutoutRegion(NativeBrowserHostPanel panel, Rectangle panelBoundsPx, double scale, ref string lastCutoutKey)
        {
            if (panel == null || !panel.IsHandleCreated || panelBoundsPx.Width <= 0 || panelBoundsPx.Height <= 0)
            {
                return;
            }

            int pw = panelBoundsPx.Width;
            int ph = panelBoundsPx.Height;
            StringBuilder keySb = new StringBuilder();
            keySb.Append(pw).Append('x').Append(ph);

            List<int[]> localHoles = null;
            if (_browserCutoutsCss.Count > 0)
            {
                for (int i = 0; i < _browserCutoutsCss.Count; i++)
                {
                    BrowserCutoutCssRect c = _browserCutoutsCss[i];
                    int gx1 = (int)Math.Floor(c.X * scale);
                    int gy1 = (int)Math.Floor(c.Y * scale);
                    int gx2 = (int)Math.Ceiling((c.X + c.W) * scale);
                    int gy2 = (int)Math.Ceiling((c.Y + c.H) * scale);

                    int lx1 = Math.Max(0, gx1 - panelBoundsPx.X);
                    int ly1 = Math.Max(0, gy1 - panelBoundsPx.Y);
                    int lx2 = Math.Min(pw, gx2 - panelBoundsPx.X);
                    int ly2 = Math.Min(ph, gy2 - panelBoundsPx.Y);
                    if (lx2 <= lx1 || ly2 <= ly1) continue;

                    int rPx = c.Radius > 0 ? (int)Math.Round(c.Radius * scale) : 0;
                    int maxR = Math.Min(lx2 - lx1, ly2 - ly1) / 2;
                    if (rPx > maxR) rPx = maxR;

                    if (localHoles == null) localHoles = new List<int[]>();
                    localHoles.Add(new int[] { lx1, ly1, lx2, ly2, rPx });
                    keySb.Append('|').Append(lx1).Append(',').Append(ly1).Append(',').Append(lx2).Append(',').Append(ly2).Append(',').Append(rPx);
                }
            }

            string nextKey = keySb.ToString();
            if (string.Equals(lastCutoutKey, nextKey, StringComparison.Ordinal))
            {
                return;
            }
            lastCutoutKey = nextKey;

            if (localHoles == null || localHoles.Count == 0)
            {
                try { NativeMethods.SetWindowRgn(panel.Handle, IntPtr.Zero, true); } catch { }
                return;
            }

            IntPtr fullRgn = IntPtr.Zero;
            try
            {
                fullRgn = NativeMethods.CreateRectRgn(0, 0, pw, ph);
                if (fullRgn == IntPtr.Zero) return;
                for (int i = 0; i < localHoles.Count; i++)
                {
                    int[] h = localHoles[i];
                    IntPtr holeRgn = h[4] > 1
                        ? NativeMethods.CreateRoundRectRgn(h[0], h[1], h[2], h[3], h[4] * 2, h[4] * 2)
                        : NativeMethods.CreateRectRgn(h[0], h[1], h[2], h[3]);
                    if (holeRgn != IntPtr.Zero)
                    {
                        NativeMethods.CombineRgn(fullRgn, fullRgn, holeRgn, NativeMethods.RGN_DIFF);
                        NativeMethods.DeleteObject(holeRgn);
                    }
                }
                int applied = NativeMethods.SetWindowRgn(panel.Handle, fullRgn, true);
                if (applied != 0)
                {
                    fullRgn = IntPtr.Zero; // Ownership transferred to OS on success
                }
            }
            catch { }
            finally
            {
                if (fullRgn != IntPtr.Zero)
                {
                    try { NativeMethods.DeleteObject(fullRgn); } catch { }
                }
            }
        }
    }
}

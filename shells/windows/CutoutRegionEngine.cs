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

                    int rx1 = gx1 - panelBoundsPx.X;
                    int ry1 = gy1 - panelBoundsPx.Y;
                    int rx2 = gx2 - panelBoundsPx.X;
                    int ry2 = gy2 - panelBoundsPx.Y;

                    // Skip cutouts that do not intersect this host panel at all.
                    if (rx2 <= 0 || ry2 <= 0 || rx1 >= pw || ry1 >= ph) continue;

                    // Keep unclamped local coordinates when creating the rounded-rect hole so
                    // popovers overhanging the panel's top/left/right/bottom edges do NOT get
                    // false rounded corners (black concave triangles) at the clipped boundary.
                    // CombineRgn(RGN_DIFF) against fullRgn [0..pw, 0..ph] clips cleanly in GDI.
                    int rPx = c.Radius > 0 ? (int)Math.Round(c.Radius * scale) : 0;
                    int maxR = Math.Min(rx2 - rx1, ry2 - ry1) / 2;
                    if (rPx > maxR) rPx = maxR;

                    if (localHoles == null) localHoles = new List<int[]>();
                    localHoles.Add(new int[] { rx1, ry1, rx2, ry2, rPx });
                    keySb.Append('|').Append(rx1).Append(',').Append(ry1).Append(',').Append(rx2).Append(',').Append(ry2).Append(',').Append(rPx);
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

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Windows;
using System.Windows.Automation;

namespace BusyClawdForAntigravity
{
    internal struct RectD : IEquatable<RectD>
    {
        public double X;
        public double Y;
        public double Width;
        public double Height;

        public RectD(double x, double y, double width, double height)
        {
            X = x;
            Y = y;
            Width = width;
            Height = height;
        }

        public double MinX { get { return X; } }
        public double MinY { get { return Y; } }
        public double MaxX { get { return X + Width; } }
        public double MaxY { get { return Y + Height; } }
        public double MidX { get { return X + Width * 0.5; } }
        public double MidY { get { return Y + Height * 0.5; } }
        public bool IsEmpty { get { return Width <= 0 || Height <= 0 || double.IsNaN(X) || double.IsNaN(Y); } }

        public RectD OffsetBy(double dx, double dy)
        {
            return new RectD(X + dx, Y + dy, Width, Height);
        }

        public RectD InsetBy(double dx, double dy)
        {
            return new RectD(X + dx, Y + dy, Width - 2 * dx, Height - 2 * dy);
        }

        public bool Contains(double px, double py)
        {
            return !IsEmpty && px >= MinX && px <= MaxX && py >= MinY && py <= MaxY;
        }

        public bool Contains(RectD other)
        {
            return !IsEmpty && !other.IsEmpty
                && other.MinX >= MinX && other.MaxX <= MaxX
                && other.MinY >= MinY && other.MaxY <= MaxY;
        }

        public RectD Intersect(RectD other)
        {
            double l = Math.Max(MinX, other.MinX);
            double t = Math.Max(MinY, other.MinY);
            double r = Math.Min(MaxX, other.MaxX);
            double b = Math.Min(MaxY, other.MaxY);
            if (r <= l || b <= t) return new RectD(0, 0, 0, 0);
            return new RectD(l, t, r - l, b - t);
        }

        public bool Intersects(RectD other)
        {
            return !Intersect(other).IsEmpty;
        }

        public bool Equals(RectD other)
        {
            return Math.Abs(X - other.X) < 0.01
                && Math.Abs(Y - other.Y) < 0.01
                && Math.Abs(Width - other.Width) < 0.01
                && Math.Abs(Height - other.Height) < 0.01;
        }

        public override bool Equals(object obj)
        {
            return obj is RectD && Equals((RectD)obj);
        }

        public override int GetHashCode()
        {
            return ((int)Math.Round(X) * 397) ^ ((int)Math.Round(Y) * 17) ^ ((int)Math.Round(Width) * 7) ^ (int)Math.Round(Height);
        }

        public static bool operator ==(RectD a, RectD b) { return a.Equals(b); }
        public static bool operator !=(RectD a, RectD b) { return !a.Equals(b); }
    }

    internal struct ControlInfo
    {
        public string Role;
        public RectD Rect;

        public ControlInfo(string role, RectD rect)
        {
            Role = role ?? "";
            Rect = rect;
        }

        public bool IsEditor
        {
            get { return Role == "Edit" || Role == "ComboBox"; }
        }

        public bool IsButton
        {
            get { return Role == "Button" || Role == "SplitButton" || Role == "MenuItem"; }
        }

        public bool IsThumbnail
        {
            get
            {
                return (Role == "Image" || IsButton || IsContainer)
                    && Rect.Height >= 62 && Rect.Height <= 180
                    && Math.Abs(Rect.Width - Rect.Height) <= 8;
            }
        }

        public bool IsContainer
        {
            get { return Role == "Group" || Role == "Pane" || Role == "Custom" || Role == "Document" || Role == "List"; }
        }
    }

    internal struct ComposerLayout
    {
        public RectD Frame;
        public double Gap;
    }

    internal sealed class Composer
    {
        public const double CanvasHeight = 48.0 + 16.0;
        private const double StatusRow = 32.0;
        private const double PreviewStride = 130.0;

        public RectD Box;
        public RectD? Card;
        public RectD? TrailingControl;
        public double? CenterGap;
        public bool IsLive;

        public RectD Edge { get { return Card.HasValue ? Card.Value : Box; } }

        public Composer(RectD box, RectD? card = null, RectD? trailingControl = null, double? centerGap = null, bool isLive = true)
        {
            Box = box;
            Card = card;
            TrailingControl = trailingControl;
            CenterGap = centerGap;
            IsLive = isLive;
        }

        public Composer Clone()
        {
            return new Composer(Box, Card, TrailingControl, CenterGap, IsLive);
        }

        public bool SameGeometry(Composer other)
        {
            if (other == null) return false;
            return Box == other.Box
                && NullableRectEquals(Card, other.Card)
                && NullableRectEquals(TrailingControl, other.TrailingControl)
                && NullableDoubleEquals(CenterGap, other.CenterGap);
        }

        private static bool NullableRectEquals(RectD? a, RectD? b)
        {
            if (!a.HasValue && !b.HasValue) return true;
            if (!a.HasValue || !b.HasValue) return false;
            return a.Value == b.Value;
        }

        private static bool NullableDoubleEquals(double? a, double? b)
        {
            if (!a.HasValue && !b.HasValue) return true;
            if (!a.HasValue || !b.HasValue) return false;
            return Math.Abs(a.Value - b.Value) < 0.01;
        }

        public static Composer Estimate(RectD window, bool sidePanel, bool question, bool stacked, bool acquiring)
        {
            double left = window.Width > 920 ? 260 : 0;
            double right = sidePanel && window.Width > 900 ? (window.Width - left) / 2.0 + 24 : 0;
            double column = window.Width - left - right;
            double width = Math.Min(736, Math.Max(1, column - 36));
            double x = window.MinX + left + (column - width) / 2.0;
            double height = (acquiring || stacked || sidePanel) && !question ? 98 : 44;
            RectD box = new RectD(x, window.MaxY - 16 - height, width, height);
            RectD? card = (question && window.Height > 310)
                ? (RectD?)new RectD(x, box.MinY - 161, width, 153)
                : null;
            return new Composer(box, card);
        }

        public static bool ValidBox(RectD r, RectD w)
        {
            double bottomGap = w.MaxY - r.MaxY;
            return bottomGap >= 4 && bottomGap <= 48
                && r.MinY >= w.MinY + 35
                && r.Height >= 34 && r.Height <= Math.Max(150, w.Height * 0.72)
                && r.Width >= 180 && r.Width < w.Width - 8
                && w.InsetBy(-2, -2).Contains(r);
        }

        public static RectD? FindEditor(IList<ControlInfo> nodes, RectD w)
        {
            for (int i = 0; i < nodes.Count; i++)
            {
                ControlInfo n = nodes[i];
                RectD t = n.Rect;
                if (n.IsEditor && t.MinY >= w.MinY + 35 && t.MaxY <= w.MaxY
                    && w.MaxY - t.MaxY <= 155 && t.Width < w.Width && t.Height >= 8
                    && w.InsetBy(-2, -2).Contains(t))
                {
                    return t;
                }
            }
            return null;
        }

        private static bool Padded(RectD child, RectD outer)
        {
            double left = child.MinX - outer.MinX;
            double right = outer.MaxX - child.MaxX;
            return Math.Abs(left - 16) <= 2 && Math.Abs(right - 16) <= 2 && Math.Abs(left - right) <= 2;
        }

        public static bool IsInnerBox(RectD child, RectD outer, bool question)
        {
            double header = child.MinY - outer.MinY;
            bool xMatch = (Math.Abs(child.MinX - outer.MinX) <= 3 && Math.Abs(child.MaxX - outer.MaxX) <= 3)
                || Padded(child, outer);
            bool hMatch = (header >= StatusRow - 2 && header <= StatusRow + 8) || (question && header >= 54);
            return child.Height >= 42 && Math.Abs(child.MaxY - outer.MaxY) <= 2 && xMatch && hMatch;
        }

        public static bool IsContentLayer(RectD child, RectD outer, bool question)
        {
            return IsInnerBox(child, outer, question)
                || (child.Height >= 42 && Math.Abs(child.MinY - outer.MinY) <= 2
                    && Math.Abs(child.MaxY - outer.MaxY) <= 2 && Padded(child, outer));
        }

        public static int? ContainerIndex(IList<ControlInfo> nodes, RectD w, RectD? previous, bool question)
        {
            RectD? text = FindEditor(nodes, w);
            int? bestIndex = null;
            double bestScore = double.MaxValue;
            for (int index = 0; index < nodes.Count; index++)
            {
                ControlInfo node = nodes[index];
                if (!node.IsContainer) continue;
                RectD r = node.Rect;
                if (!ValidBox(r, w)) continue;
                bool sameColumn = previous.HasValue
                    && Math.Abs(previous.Value.MinX - r.MinX) <= 6
                    && Math.Abs(previous.Value.MaxX - r.MaxX) <= 6;
                double bottomGap = w.MaxY - r.MaxY;
                bool aligned = bottomGap >= 10 && bottomGap <= 28;
                bool containsEditor = text.HasValue
                    && r.InsetBy(-2, -2).Contains(text.Value)
                    && r.MaxY - text.Value.MaxY <= 120;
                bool hasEndButton = false;
                for (int j = 0; j < index; j++)
                {
                    ControlInfo child = nodes[j];
                    RectD b = child.Rect;
                    double bGap = r.MaxY - b.MidY;
                    double endDist = Math.Min(b.MidX - r.MinX, r.MaxX - b.MidX);
                    if (child.IsButton && b.Height >= 12 && b.Height <= 60 && b.Width >= 10 && b.Width <= 72
                        && bGap >= 10 && bGap <= 48 && endDist >= 8 && endDist <= 76)
                    {
                        hasEndButton = true;
                        break;
                    }
                }
                bool insidePrevious = previous.HasValue && IsContentLayer(r, previous.Value, false);
                if (!containsEditor && !(aligned && (hasEndButton || sameColumn || insidePrevious))) continue;

                bool hasInner = false;
                for (int j = 0; j < index; j++)
                {
                    ControlInfo child = nodes[j];
                    if (child.IsContainer && IsContentLayer(child.Rect, r, question)
                        && (!text.HasValue || child.Rect.InsetBy(-2, -2).Contains(text.Value)))
                    {
                        hasInner = true;
                        break;
                    }
                }
                if (hasInner) continue;

                double targetWidth = previous.HasValue ? previous.Value.Width : 736.0;
                double score = Math.Max(0, Math.Abs(bottomGap - 19) - 3) * 6.0
                    + Math.Max(0, 44 - r.Height) * 2.0
                    + Math.Abs(r.Width - targetWidth) * 0.03
                    - Math.Min(r.Height, 900) / 1000.0;
                if (sameColumn) score -= 1.0;
                if (!bestIndex.HasValue || score < bestScore)
                {
                    bestIndex = index;
                    bestScore = score;
                }
            }
            return bestIndex;
        }

        public static RectD VisibleBox(RectD r, IList<ControlInfo> evidence, RectD? previous, out bool held)
        {
            held = false;
            if (r.Height < 42 + StatusRow) return r;
            for (int i = 0; i < evidence.Count; i++)
            {
                ControlInfo item = evidence[i];
                if ((item.IsContainer || item.IsEditor) && IsInnerBox(item.Rect, r, false))
                {
                    return item.Rect;
                }
            }
            bool trim = false;
            for (int i = 0; i < evidence.Count; i++)
            {
                ControlInfo item = evidence[i];
                RectD c = item.Rect;
                double inset = c.MinX - r.MinX;
                if (inset >= 6 && inset <= 22 && r.InsetBy(-2, -2).Contains(c))
                {
                    bool tile = item.IsThumbnail || (item.Role == "Text"
                        && Math.Abs(c.Width - 122) <= 3 && Math.Abs(c.Height - 122) <= 3 && Math.Abs(inset - 12) <= 2);
                    if (tile || item.IsEditor)
                    {
                        double extra = c.MinY - r.MinY - (tile ? inset : 15);
                        if (item.IsEditor && extra >= PreviewStride - 3)
                        {
                            extra -= Math.Round(extra / PreviewStride) * PreviewStride;
                        }
                        if (Math.Abs(extra) <= 3) return r;
                        if (Math.Abs(extra - StatusRow) <= 3) trim = true;
                    }
                }
                if (Math.Abs(c.MidX - r.MidX) <= 24 && c.Width < r.Width * 0.65)
                {
                    if ((item.IsButton || item.IsContainer) && c.Height >= 26 && c.Height <= 40
                        && c.MinY < r.MinY && Math.Abs(c.MaxY + 8 - r.MinY - StatusRow) <= 2)
                    {
                        trim = true;
                    }
                    if (item.Role == "Text" && c.Height >= 12 && c.Height <= 24 && c.Width >= 36
                        && Math.Abs(c.MidY - r.MinY - 7) <= 2
                        && (Math.Abs(r.Height - 130) <= 2 || Math.Abs(r.Height - 260) <= 2))
                    {
                        trim = true;
                    }
                }
            }
            if (trim) return new RectD(r.MinX, r.MinY + StatusRow, r.Width, r.Height - StatusRow);
            if (previous.HasValue && IsInnerBox(previous.Value, r, false))
            {
                held = true;
                return previous.Value;
            }
            return r;
        }

        public static RectD? Input(IList<ControlInfo> nodes, RectD w, RectD? previous)
        {
            int? idx = ContainerIndex(nodes, w, previous, false);
            if (idx.HasValue) return nodes[idx.Value].Rect;
            RectD? editorOpt = FindEditor(nodes, w);
            if (!editorOpt.HasValue) return null;
            RectD t = editorOpt.Value;
            if (w.MaxY - t.MaxY < 12) return null;
            bool stacked = (w.MaxY - t.MaxY > 48) || (t.Height > 32);
            double top = t.MinY - (stacked ? 15 : Math.Max(0, (44 - t.Height) / 2.0));
            double minY = Math.Min(top, w.MaxY - (stacked ? 114 : 60));
            double x, right;
            if (previous.HasValue && t.MinX >= previous.Value.MinX - 2 && t.MaxX <= previous.Value.MaxX + 2
                && Math.Abs(t.MinX - previous.Value.MinX) < 68)
            {
                x = previous.Value.MinX;
                right = previous.Value.MaxX;
            }
            else
            {
                if (t.Width < 110) return null;
                x = Math.Max(w.MinX + 8, t.MinX - (stacked ? 12 : 40));
                right = Math.Min(w.MaxX - 8, t.MaxX + (stacked ? 12 : 112));
            }
            RectD box = new RectD(x, minY, right - x, w.MaxY - 16 - minY);
            return ValidBox(box, w) ? (RectD?)box : null;
        }

        public Composer WithOverlays(IList<ControlInfo> nodes, RectD window, bool question, bool linked)
        {
            Composer result = Clone();
            for (int index = 0; index < nodes.Count; index++)
            {
                ControlInfo item = nodes[index];
                RectD r = item.Rect;
                double gap = Box.MinY - r.MaxY;
                if (r.MinY < window.MinY + 30 || gap < -2 || gap > 18) continue;
                bool aligned = Math.Abs(r.MinX - Box.MinX) <= 16 && Math.Abs(r.MaxX - Box.MaxX) <= 16;
                if (item.IsContainer && aligned && r.Height >= 54)
                {
                    if (!question || r.Height >= window.Height * 0.66 || (!linked && Math.Abs(gap - 8) > 2)) continue;
                    if (result.Card.HasValue && Math.Abs(Box.MinY - result.Card.Value.MaxY - 8) <= Math.Abs(gap - 8)) continue;
                    result.Card = r;
                    continue;
                }
                double limitMinY = result.TrailingControl.HasValue ? result.TrailingControl.Value.MinY : Box.MinY;
                if (r.MinY >= limitMinY) continue;
                if (item.IsContainer && aligned && r.Height >= 22 && r.Height < 54)
                {
                    bool hasAction = false;
                    for (int j = 0; j < index; j++)
                    {
                        ControlInfo child = nodes[j];
                        RectD b = child.Rect;
                        if (child.IsButton && b.Height >= 12 && b.Height <= 44 && b.Width >= 12 && b.Width <= 96
                            && (r.MaxX - b.MidX) >= 6 && (r.MaxX - b.MidX) <= 100
                            && Math.Abs(b.MidY - r.MidY) <= 6 && r.InsetBy(-2, -2).Contains(b))
                        {
                            hasAction = true;
                            break;
                        }
                    }
                    if (hasAction && (linked || gap <= 8))
                    {
                        result.TrailingControl = r;
                    }
                }
            }
            return result;
        }

        public double? ProtectedWidth(IList<ControlInfo> nodes, bool wrapped)
        {
            double width = 0;
            for (int i = 0; i < nodes.Count; i++)
            {
                ControlInfo item = nodes[i];
                RectD r = item.Rect;
                double d = Math.Abs(r.MidX - Box.MidX);
                double gap = Box.MinY - r.MaxY;
                if (!(item.IsButton || item.IsContainer) || d > 12 || r.Height < 22 || r.Height > 48
                    || r.Width < 20 || r.Width > Math.Max(260, Box.Width * 0.55)
                    || gap < 2 || gap > 28) continue;
                if (item.IsButton && r.Width >= 24 && r.Width <= 42 && Math.Abs(r.Width - r.Height) <= 4
                    && Math.Abs(Box.MinY - r.MidY - 40) <= 5)
                {
                    return Math.Ceiling(r.Width + d * 2 + 16);
                }
                width = Math.Max(width, r.Width + d * 2 + 16);
            }
            if (width > 0) return Math.Ceiling(width);
            if (wrapped || nodes.Count == 0) return null;
            for (int i = 0; i < nodes.Count; i++)
            {
                ControlInfo item = nodes[i];
                if (item.Role == "Text" && Math.Abs(item.Rect.MidX - Box.MidX) <= 24
                    && Math.Abs(Box.MinY - item.Rect.MidY - 25) <= 4 && item.Rect.Width < 230)
                {
                    return null;
                }
            }
            return 0;
        }

        public ComposerLayout? ComputeLayout(RectD window, double zoom, double yOffset)
        {
            RectD r = Edge.Intersect(window);
            if (r.IsEmpty || r.Width < 140) return null;
            double baseLine = !Card.HasValue && TrailingControl.HasValue
                ? Math.Min(r.MinY, TrailingControl.Value.MinY)
                : r.MinY;
            baseLine += yOffset;
            double space = baseLine - window.MinY - 6;
            if (space < 30) return null;
            double w = Math.Floor(r.Width);
            double h = Math.Floor(Math.Min(zoom * CanvasHeight, space));
            double gap = !Card.HasValue
                ? Math.Min(w - 16, CenterGap.HasValue ? CenterGap.Value : Math.Min(192, w - 64))
                : 0;
            if (gap < 0) gap = 0;
            ComposerLayout layout = new ComposerLayout();
            layout.Frame = new RectD(Math.Round(r.MinX), Math.Round(baseLine - h), w, h);
            layout.Gap = gap;
            return layout;
        }

        public static void VerifyGeometry()
        {
            RectD w = new RectD(0, 0, 2056, 1290);
            Composer one = Estimate(w, false, false, false, false);
            Composer two = Estimate(w, true, false, false, false);
            Composer ask = Estimate(w, false, true, false, false);
            if (one.Box != new RectD(790, 1230, 736, 44)) throw new Exception("one.Box mismatch");
            if (two.Box != new RectD(329, 1176, 736, 98)) throw new Exception("two.Box mismatch");
            if (Math.Abs(ask.Edge.MinY - 1069) > 0.1 || Math.Abs(ask.Edge.MaxX - 1526) > 0.1) throw new Exception("ask.Edge mismatch");

            var inlineEdit = new ControlInfo("Edit", new RectD(830, 1242, 580, 20));
            var expandedEdit = new ControlInfo("Edit", new RectD(341, 1191, 710, 40));
            if (Input(new List<ControlInfo> { inlineEdit, new ControlInfo("Group", one.Box) }, w, null) != one.Box)
                throw new Exception("inline Input mismatch");
            if (Input(new List<ControlInfo> { expandedEdit, new ControlInfo("Group", two.Box) }, w, null) != two.Box)
                throw new Exception("expanded Input mismatch");

            var search = new ControlInfo("Edit", new RectD(1308, 345, 580, 50));
            if (Input(new List<ControlInfo> { search }, w, null).HasValue)
                throw new Exception("search bar must not match composer");

            Composer stacked = Estimate(w, false, false, true, false);
            if (Math.Abs(stacked.Box.MinY - 1176) > 0.1) throw new Exception("stacked.Box mismatch");

            ComposerLayout? l1 = one.ComputeLayout(w, 2.0, 0);
            if (!l1.HasValue || Math.Abs(l1.Value.Frame.MaxY - one.Box.MinY) > 0.5 || Math.Abs(l1.Value.Frame.Height - 128) > 0.5)
                throw new Exception("layout alignment mismatch");

            ComposerLayout? lAsk = ask.ComputeLayout(w, 2.0, 0);
            if (!lAsk.HasValue || Math.Abs(lAsk.Value.Gap) > 0.1 || Math.Abs(lAsk.Value.Frame.MaxY - ask.Edge.MinY) > 0.5)
                throw new Exception("question card layout mismatch");

            RectD narrow = new RectD(0, 0, 410, 320);
            Composer compact = Estimate(narrow, false, true, false, false);
            ComposerLayout? lNarrow = compact.ComputeLayout(narrow, 4.0, 0);
            if (!lNarrow.HasValue || !narrow.Contains(lNarrow.Value.Frame))
                throw new Exception("narrow layout out of bounds");

            RectD agyW = new RectD(0, 0, 2000, 1254);
            RectD agyBox = new RectD(251, 1152, 767, 80);
            var agyEditor = new ControlInfo("Edit", new RectD(284, 1168, 680, 20));
            var agyGroup = new ControlInfo("Group", agyBox);
            if (ContainerIndex(new List<ControlInfo> { agyEditor, agyGroup }, agyW, null, false) != 1)
                throw new Exception("Antigravity composer containerIndex mismatch");

            var tracker = new CenterGapTracker();
            RectD plain = new RectD(640.5, 1176, 736, 98);
            var mainGroup = new ControlInfo("Group", new RectD(260, 44, 1496, 1246));
            var timer = new ControlInfo("Group", new RectD(926.5, 1134, 164, 34));
            var baseComp = new Composer(plain);
            if (tracker.Measure(baseComp, new List<ControlInfo> { timer }, true) != 180)
                throw new Exception("CenterGapTracker timer width mismatch");
            // Two clear samples keep the gap; third clears it.
            if (tracker.Measure(baseComp, new List<ControlInfo> { mainGroup }, false) != 180)
                throw new Exception("CenterGapTracker hysteresis 1 mismatch");
            if (tracker.Measure(baseComp, new List<ControlInfo> { mainGroup }, false) != 180)
                throw new Exception("CenterGapTracker hysteresis 2 mismatch");
            if (tracker.Measure(baseComp, new List<ControlInfo> { mainGroup }, false) != 0)
                throw new Exception("CenterGapTracker clear mismatch");
        }
    }

    internal sealed class CenterGapTracker
    {
        private RectD? anchor;
        private double? gap;
        private int clearSamples;

        public double? Measure(Composer form, IList<ControlInfo> nodes, bool wrapped)
        {
            if (!anchor.HasValue || anchor.Value != form.Box)
            {
                anchor = form.Box;
                gap = null;
                clearSamples = 0;
            }
            double? width = form.ProtectedWidth(nodes, wrapped);
            if (!width.HasValue)
            {
                clearSamples = 0;
                if (wrapped && nodes.Count > 0 && gap.HasValue && gap.Value == 0) gap = null;
                return gap;
            }
            if (width.Value == 0 && gap.HasValue && gap.Value > 0 && clearSamples < 2)
            {
                clearSamples++;
            }
            else
            {
                gap = width.Value;
                clearSamples = 0;
            }
            return gap;
        }
    }

    // Windows UI Automation probe: strictly inspects control type, hierarchy, and screen geometry.
    // Never reads text values, titles, names, or contents.
    internal sealed class ComposerProbe
    {
        private readonly int pid;
        private readonly TreeWalker walker = TreeWalker.RawViewWalker;
        private readonly CenterGapTracker centerGap = new CenterGapTracker();
        private AutomationElement cachedContainer;
        private AutomationElement cachedEditor;
        private readonly Stopwatch clock = Stopwatch.StartNew();
        private long deadlineMs;

        private struct Hit
        {
            public AutomationElement Element;
            public ControlInfo Control;
        }

        public ComposerProbe(int processId)
        {
            pid = processId;
        }

        private bool InBudget
        {
            get { return clock.ElapsedMilliseconds < deadlineMs; }
        }

        private static string RoleOf(AutomationElement el)
        {
            ControlType ct = el.Current.ControlType;
            if (ct == null) return "";
            if (ct == ControlType.Edit) return "Edit";
            if (ct == ControlType.ComboBox) return "ComboBox";
            if (ct == ControlType.Button) return "Button";
            if (ct == ControlType.SplitButton) return "SplitButton";
            if (ct == ControlType.MenuItem) return "MenuItem";
            if (ct == ControlType.Image) return "Image";
            if (ct == ControlType.Group) return "Group";
            if (ct == ControlType.Pane) return "Pane";
            if (ct == ControlType.Custom) return "Custom";
            if (ct == ControlType.Document) return "Document";
            if (ct == ControlType.List) return "List";
            if (ct == ControlType.Text) return "Text";
            if (ct == ControlType.Window) return "Window";
            return "";
        }

        private List<Hit> Chain(AutomationElement start, double dpiScale, int limit)
        {
            var nodes = new List<Hit>();
            AutomationElement cur = start;
            for (int i = 0; i < limit && cur != null && InBudget; i++)
            {
                try
                {
                    if (cur.Current.ProcessId != pid) break;
                    string role = RoleOf(cur);
                    if (role == "Window") break;
                    Rect b = cur.Current.BoundingRectangle;
                    if (!b.IsEmpty && b.Width > 0 && b.Height > 0
                        && !double.IsInfinity(b.Left) && !double.IsInfinity(b.Top))
                    {
                        RectD dip = new RectD(b.Left / dpiScale, b.Top / dpiScale, b.Width / dpiScale, b.Height / dpiScale);
                        nodes.Add(new Hit { Element = cur, Control = new ControlInfo(role, dip) });
                    }
                    cur = walker.GetParent(cur);
                }
                catch
                {
                    break;
                }
            }
            return nodes;
        }

        private AutomationElement HitPoint(double dipX, double dipY, double dpiScale)
        {
            if (!InBudget) return null;
            try
            {
                AutomationElement el = AutomationElement.FromPoint(new Point(dipX * dpiScale, dipY * dpiScale));
                if (el != null && el.Current.ProcessId == pid) return el;
            }
            catch { }
            return null;
        }

        private AutomationElement Focused()
        {
            if (!InBudget) return null;
            try
            {
                AutomationElement el = AutomationElement.FocusedElement;
                if (el != null && el.Current.ProcessId == pid) return el;
            }
            catch { }
            return null;
        }

        public Composer Measure(RectD w, double dpiScale, RectD? previous, bool sidePanel, bool question)
        {
            deadlineMs = clock.ElapsedMilliseconds + 160;
            List<Hit> bodyPath = new List<Hit>();
            RectD? body = null;
            RectD? fallback = null;

            Action<List<Hit>> inspect = delegate(List<Hit> hits)
            {
                if (hits == null || hits.Count == 0) return;
                var nodes = hits.Select(h => h.Control).ToList();
                RectD? ed = Composer.FindEditor(nodes, w);
                if (ed.HasValue)
                {
                    for (int i = 0; i < hits.Count; i++)
                    {
                        if (hits[i].Control.IsEditor && hits[i].Control.Rect == ed.Value)
                        {
                            cachedEditor = hits[i].Element;
                            break;
                        }
                    }
                }
                int? idx = Composer.ContainerIndex(nodes, w, previous, question);
                if (idx.HasValue)
                {
                    cachedContainer = hits[idx.Value].Element;
                    body = nodes[idx.Value].Rect;
                    bodyPath = hits;
                }
                else if (!fallback.HasValue)
                {
                    fallback = Composer.Input(nodes, w, previous);
                }
            };

            if (cachedContainer != null)
            {
                var hits = Chain(cachedContainer, dpiScale, 5);
                if (hits.Count > 0 && hits[0].Control.IsContainer && Composer.ValidBox(hits[0].Control.Rect, w))
                {
                    inspect(hits);
                    if (!body.HasValue)
                    {
                        body = hits[0].Control.Rect;
                        bodyPath = hits;
                    }
                }
                else
                {
                    cachedContainer = null;
                }
            }
            if (!body.HasValue && cachedEditor != null) inspect(Chain(cachedEditor, dpiScale, 14));
            if (!body.HasValue)
            {
                AutomationElement f = Focused();
                if (f != null) inspect(Chain(f, dpiScale, 14));
            }

            if (!body.HasValue)
            {
                var points = new List<Point>();
                Action<double, double> addPt = delegate(double x, double y)
                {
                    if (!w.Contains(x, y)) return;
                    for (int i = 0; i < points.Count; i++)
                    {
                        if (Math.Abs(points[i].X - x) < 12 && Math.Abs(points[i].Y - y) < 8) return;
                    }
                    points.Add(new Point(x, y));
                };
                RectD? prevBox = fallback.HasValue ? fallback : previous;
                if (prevBox.HasValue)
                {
                    RectD b = prevBox.Value;
                    addPt(b.MinX + Math.Min(90, b.Width * 0.25), b.MinY + 24);
                    addPt(b.MidX, b.MinY + 24);
                    addPt(b.MaxX - 56, b.MaxY - 22);
                    addPt(b.MinX + 22, b.MaxY - 22);
                }
                RectD full = Composer.Estimate(w, false, false, false, false).Box;
                RectD half = Composer.Estimate(w, true, false, false, false).Box;
                double[] ys = new double[] { w.MaxY - 76, w.MaxY - 64, w.MaxY - 90, w.MaxY - 43 };
                double[] fullXs = new double[] { full.MidX - 30, full.MinX + 80, full.MaxX - 56 };
                double[] leftXs = new double[] { w.MinX + 340, half.MidX - 30, half.MaxX - 56, w.MinX + 120 };
                double[][] groups = sidePanel ? new double[][] { leftXs, fullXs } : new double[][] { fullXs, leftXs };
                for (int g = 0; g < groups.Length; g++)
                {
                    for (int yi = 0; yi < ys.Length; yi++)
                    {
                        for (int xi = 0; xi < groups[g].Length; xi++)
                        {
                            addPt(groups[g][xi], ys[yi]);
                        }
                    }
                }
                for (int i = 0; i < points.Count && InBudget && !body.HasValue; i++)
                {
                    AutomationElement hit = HitPoint(points[i].X, points[i].Y, dpiScale);
                    if (hit != null) inspect(Chain(hit, dpiScale, 14));
                }
            }

            if (body.HasValue && body.Value.Height >= 74)
            {
                RectD raw = body.Value;
                var ev = bodyPath.Select(h => h.Control).ToList();
                bool held;
                RectD vis = Composer.VisibleBox(raw, ev, previous, out held);
                if ((held || vis == raw) && InBudget)
                {
                    AutomationElement topHit = HitPoint(raw.MidX, raw.MinY + 6, dpiScale);
                    if (topHit != null)
                    {
                        var topPath = Chain(topHit, dpiScale, 6);
                        ev.AddRange(topPath.Select(h => h.Control));
                        vis = Composer.VisibleBox(raw, ev, previous, out held);
                    }
                }
                if (held) return new Composer(vis, isLive: false);
                body = vis;
            }

            RectD? live = body.HasValue ? body : fallback;
            RectD? chosen = live ?? previous;
            if (!chosen.HasValue || !Composer.ValidBox(chosen.Value, w)) return null;

            Composer result = new Composer(chosen.Value, null, null, null, live.HasValue);
            RectD anchor = result.Box;
            if (live.HasValue && InBudget)
            {
                AutomationElement rightAbove = HitPoint(anchor.MaxX - 22, anchor.MinY - 18, dpiScale);
                if (rightAbove != null)
                {
                    var p = Chain(rightAbove, dpiScale, 8);
                    result = result.WithOverlays(p.Select(h => h.Control).ToList(), w, question, false);
                }
            }
            if (live.HasValue && !result.Card.HasValue && InBudget)
            {
                AutomationElement centerHit = HitPoint(anchor.MidX, anchor.MinY - 32, dpiScale);
                var centerControls = centerHit != null
                    ? Chain(centerHit, dpiScale, 6).Select(h => h.Control).ToList()
                    : new List<ControlInfo>();
                result.CenterGap = centerGap.Measure(result, centerControls, false);
            }
            return result;
        }
    }
}

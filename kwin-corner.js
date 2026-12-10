// KWin script (KDE Plasma 6), loaded by main.js over D-Bus. Wayland apps can't place their own
// windows, so KWin itself puts the measuring window in the bottom-right corner, or wherever the
// user last dragged it (remembered while the app runs).
let dragged = null;
function place(w) {
    if (w.caption !== 'Respira · medição') return;
    const area = workspace.clientArea(KWin.PlacementArea, w);
    const g = w.frameGeometry;
    const pos = dragged || { x: area.x + area.width - g.width - 12, y: area.y + area.height - g.height - 12 };
    w.frameGeometry = { x: pos.x, y: pos.y, width: g.width, height: g.height };
}
workspace.windowAdded.connect((w) => {
    place(w);
    w.captionChanged.connect(() => place(w));  // the title may arrive after the window
    w.interactiveMoveResizeFinished.connect(() => {
        if (w.caption === 'Respira · medição') dragged = { x: w.frameGeometry.x, y: w.frameGeometry.y };
    });
});

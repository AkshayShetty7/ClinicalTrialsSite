/**
 * Prints an HTML document through a hidden iframe in the SAME window, so PDF
 * export works even when the browser blocks pop-ups (UI-043). The user picks
 * "Save as PDF" in the print dialog.
 */
export function printHtmlInFrame(html: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, {
    position: "fixed",
    right: "0",
    bottom: "0",
    width: "0",
    height: "0",
    border: "0",
    visibility: "hidden",
  });

  let printed = false;
  const cleanup = () => setTimeout(() => frame.remove(), 1000);
  const doPrint = () => {
    if (printed) return;
    printed = true;
    const win = frame.contentWindow;
    if (!win) {
      frame.remove();
      throw new Error("Could not open the print preview.");
    }
    win.addEventListener("afterprint", cleanup);
    win.focus();
    win.print();
    // Fallback if afterprint never fires (some browsers).
    setTimeout(() => frame.remove(), 60_000);
  };

  frame.onload = doPrint;
  document.body.appendChild(frame);
  frame.srcdoc = html;
  setTimeout(doPrint, 800);
}
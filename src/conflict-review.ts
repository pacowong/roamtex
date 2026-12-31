import { diffLines } from "diff";

export function renderLineDiff(target: HTMLElement, base: string, revision: string) {
  const fragment = document.createDocumentFragment();
  let renderedRows = 0;
  for (const change of diffLines(base, revision)) {
    const lines = change.value.split("\n");
    if (lines.at(-1) === "") lines.pop();
    for (const rawLine of lines) {
      if (rawLine === "" && change.value === "") continue;
      const row = document.createElement("div");
      const kind = change.added ? "added" : change.removed ? "removed" : "same";
      row.className = `conflict-diff-line conflict-diff-line-${kind}`;
      const marker = document.createElement("span");
      marker.className = "conflict-diff-marker";
      marker.textContent = change.added ? "+" : change.removed ? "−" : " ";
      const text = document.createElement("span");
      text.textContent = rawLine.replace(/\r$/, "") || " ";
      row.append(marker, text);
      fragment.append(row);
      renderedRows += 1;
    }
  }
  if (!renderedRows) {
    const empty = document.createElement("p");
    empty.className = "conflict-diff-empty";
    empty.textContent = "No changes from the last synced version.";
    fragment.append(empty);
  }
  target.replaceChildren(fragment);
}

// Just enough Markdown for docs/GUIDE.md: headings, paragraphs, lists, tables, fenced code, quotes, rules and the
// inline marks. Everything is escaped first; links keep only #anchors and http(s) targets, other paths stay as text.
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const slug = (s) => s.toLowerCase().replace(/[`*]/g, "").replace(/[^a-z0-9 _-]/g, "").trim().replace(/ /g, "-");

function inline(s) {
  const code = [];
  s = s.replace(/`([^`]+)`/g, (m, c) => `\u0000${code.push(`<code>${esc(c)}</code>`) - 1}\u0000`);
  s = esc(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) => (/^(#|https?:\/\/)/.test(href) ? `<a href="${href}">${text}</a>` : text))
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => code[+i]);
}

export function render(md) {
  const lines = md.replace(/\r/g, "").split("\n");
  const out = [], toc = [];
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const starts = (l) => /^(#{1,4} |```|\||> ?|---$|\s*([-*]|\d+\.) )/.test(l);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if (line.startsWith("```")) {
      const body = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) body.push(lines[i]);
      i++;
      out.push(`<pre class="cut" tabindex="0"><code>${esc(body.join("\n"))}</code></pre>`);
    } else if ((m = line.match(/^(#{1,4}) (.*)/))) {
      const level = m[1].length, id = slug(m[2]);
      if (level === 2) toc.push({ id, text: m[2].replace(/[`*]/g, "") });
      out.push(`<h${level} id="${id}">${inline(m[2])}</h${level}>`);
      i++;
    } else if (line === "---") {
      i++;
    } else if (line.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) if (!/^\|[\s:|-]+\|?$/.test(lines[i])) rows.push(cells(lines[i]));
      const [head, ...body] = rows;
      const empty = head.every((c) => !c);
      out.push(`<table>${empty ? "" : `<thead><tr>${head.map((c) => `<th scope="col">${inline(c)}</th>`).join("")}</tr></thead>`}<tbody>${body.map((r) => `<tr>${r.map((c, k) => (k ? `<td>${inline(c)}</td>` : `<th scope="row">${inline(c)}</th>`)).join("")}</tr>`).join("")}</tbody></table>`);
    } else if (line.startsWith(">")) {
      const body = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) body.push(lines[i].replace(/^> ?/, ""));
      out.push(`<blockquote><p>${inline(body.join(" "))}</p></blockquote>`);
    } else if ((m = line.match(/^([-*]|\d+\.) /))) {
      const ordered = /\d/.test(m[1]);
      const items = [];
      while (i < lines.length) {
        const item = lines[i].match(/^([-*]|\d+\.) (.*)/);
        if (item) { items.push([item[2]]); i++; continue; }
        // indented lines and fences belong to the item above
        if (items.length && /^\s{2,}\S/.test(lines[i])) { items.at(-1).push(lines[i].replace(/^\s{3}/, "")); i++; continue; }
        if (!lines[i].trim() && /^(\s{2,}\S|([-*]|\d+\.) )/.test(lines[i + 1] || "")) { items.at(-1)?.push(""); i++; continue; }
        break;
      }
      const li = items.map((body) => {
        const cut = body.findIndex((l) => !l.trim() || l.trim().startsWith("```"));
        const head = (cut < 0 ? body : body.slice(0, cut)).map((l) => l.trim()).join(" ");
        const rest = cut < 0 ? "" : render(body.slice(cut).map((l) => (l.startsWith("```") ? l.trim() : l)).join("\n")).html;
        return `<li>${inline(head)}${rest}</li>`;
      });
      out.push(`<${ordered ? "ol" : "ul"}>${li.join("")}</${ordered ? "ol" : "ul"}>`);
    } else {
      const body = [line];
      for (i++; i < lines.length && lines[i].trim() && !starts(lines[i]); i++) body.push(lines[i]);
      out.push(`<p>${inline(body.join(" "))}</p>`);
    }
  }
  return { html: out.join("\n"), toc };
}

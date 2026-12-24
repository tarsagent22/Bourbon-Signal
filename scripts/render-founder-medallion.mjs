// Rebuild the two shared transparent faces with node scripts/render-founder-medallion.mjs.
// The center of the large medal is typeset by the app for each membership.
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const ink = "#291805";
const band = "#291908";
const radial = (count, draw) => Array.from({ length: count }, (_, i) =>
  `<g transform="rotate(${i * 360 / count})">${draw(i)}</g>`).join("");
const circle = (r, fill, stroke = "none", width = 0) =>
  `<circle r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const star = (x, y, r) => `<polygon transform="translate(${x} ${y})" points="${Array.from({ length: 10 }, (_, i) => {
  const t = i * Math.PI / 5, a = i % 2 ? r * .455 : r;
  return [a * Math.sin(t), -a * Math.cos(t)].join(",");
}).join(" ")}"/>`;
function arc(str, bottom) {
  const step = bottom ? -10.25 : 10.3;
  return Array.from(str, (c, i) => `<text transform="rotate(${(i - (str.length - 1) / 2) * step})" y="${bottom ? 209 : -181}"
    font-family="Arial, sans-serif" font-size="36" font-weight="bold" text-anchor="middle">${c}</text>`).join("");
}

// Barrel staves, hoops and the two radio waves on each side.
const barrel = `<g stroke="${ink}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" fill="none">
  <path d="M-27-34 Q0-41 27-34 Q40 0 27 34 Q0 41-27 34 Q-40 0-27-34Z"/>
  <path d="M-31-20Q0-26 31-20 M-31 20Q0 26 31 20 M-9-35Q-14 0-9 35 M9-35Q14 0 9 35" stroke-width="4"/>
  <path d="M-47-15Q-55 0-47 15M-59-25Q-72 0-59 25 M47-15Q55 0 47 15M59-25Q72 0 59 25"/>
</g>`;
const defs = `<defs>
  <linearGradient id="rim" x2="88%" y2="72%">
    <stop stop-color="#a06012"/><stop offset=".18" stop-color="#ffed9a"/><stop offset=".33" stop-color="#eab34f"/>
    <stop offset=".48" stop-color="#945414"/><stop offset=".7" stop-color="#fff2b0"/><stop offset=".87" stop-color="#efbd61"/><stop offset="1" stop-color="#864714"/>
  </linearGradient>
  <linearGradient id="face" x1="12%" y1="8%" x2="83%" y2="100%">
    <stop stop-color="#da9739"/><stop offset=".25" stop-color="#ffdf89"/><stop offset=".5" stop-color="#f1bb59"/>
    <stop offset=".76" stop-color="#ffe29a"/><stop offset="1" stop-color="#c1822c"/>
  </linearGradient>
</defs>`;

for (const small of [false, true]) {
  const detail = small
    ? `${circle(215, "url(#face)", ink, 18)}<g transform="scale(2.83)">${barrel}</g>`
    : `${radial(108, () => '<path d="M0 -249 V-231" stroke="#522700" opacity=".55" stroke-width="3.5"/>')}
      ${circle(233, band, "url(#face)", 6)}${circle(223, "none", "#edb862", 2)}
      <g fill="#ffe3a1">${arc("FOUNDING MEMBER", false)}${arc("BOURBON SIGNAL", true)}
        ${star(-196, 0, 16)}${star(196, 0, 16)}</g>
      ${circle(165, "url(#rim)")}${circle(159, "url(#face)", ink, 3)}
      ${radial(72, () => '<circle cy="-150" r="2.2" fill="#8e5214"/>')}
      <g transform="translate(0 -85) scale(.93)">${barrel}</g>
      <g stroke="${ink}" stroke-width="3" fill="none"><path d="M-115-37 H115 M-115 72 H115"/></g>
      <g fill="${ink}">${star(0,105,20)}${star(-44,101,10)}${star(44,101,10)}</g>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="-256 -256 512 512">
    ${defs}${circle(253, "url(#rim)", "#a06424", 4)}${detail}</svg>`;
  const output = fileURLToPath(new URL(`../shared/founder-${small ? "mark" : "seal"}.png`, import.meta.url));
  await sharp(Buffer.from(svg)).resize(small ? 128 : 512).png({ palette: true, colours: 256 }).toFile(output);
}

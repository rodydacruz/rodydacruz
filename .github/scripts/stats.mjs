// Builds the old-terminal-style card in the README, as linked images in stats/,
// that says who I am, what I worked on last, and what I'm good at.
// Run every half hour by .github/workflows/profile-stats.yml. No dependencies (Node 18+).
import fs from "node:fs";
import path from "node:path";

const USER = process.env.GH_USER || "rodydacruz";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUT = "stats";
const SITE = `https://${USER}.github.io/`; // where a click outside the projects goes

// ---------- edit these ----------

const ABOUT = [
  "Working as a web developer, studying mechanical engineering.",
  "I also make games, and tools that fix my own small problems.",
];

// Each list is shown on one line, so keep it short.
const SKILLS = ["solve-problems/", "discover-new-problems/", "tech-native/"];
const TECH = ["software-development/", "embedded-systems/", "mcp-servers/", "mechanical-design/"];

const RECENT = 5; // how many projects to list

// Every public repo you contributed to in the past year is found by itself,
// whoever owns it. These accounts are also checked directly, because GitHub can
// take up to a day to count a new contribution.
const OWNERS = [USER, "katxupa"];

// Never listed: this repo (the bot commits here) and the website's deploy copy.
// To hide something, add "owner/name", or "owner" for everything they have.
const SKIP = [`${USER}/${USER}`, `${USER}/${USER}.github.io`];

// One line per project. In a fork or shared repo, say what you did.
// A repo that isn't here shows its GitHub description.
const NOTES = {
  "libras-server": "turns Portuguese text into Brazilian sign language, in 3D",
  "eve-esi-mcp": "lets an AI read EVE Online data; I added the game-log tools",
  "AnyPS5": "ports PS5 executables to PC; 2 of my pull requests are in it",
  "algebra-linear": "linear algebra as a game, in Portuguese and Kriolu",
  "mpk-obs-plugin": "controls OBS from a MIDI keyboard; I added automatic setup",
  "gyro-cursor": "use an Android phone without touching the screen",
  "baza_tiru": "a space shooter I'm moving from Godot to Unreal",
};

// --------------------------------

// dark: green phosphor on black. light: black text on a see-through background.
const THEMES = {
  dark: { BG: "#000000", BAR_BG: "#0c0c0c", FG: "#33ff66", DIM: "#1a7a35", HI: "#ccffdd" },
  light: { BG: "none", BAR_BG: "#f6f8fa", FG: "#1f2328", DIM: "#8c959f", HI: "#000000" },
};
const FONT = "Consolas, 'Courier New', 'DejaVu Sans Mono', monospace";
const W = 840, LH = 22, L = 24; // card width, line height, left margin
const CH = 8.45; // widest character among the fonts above, at 14px

async function api(p, body) {
  const res = await fetch("https://api.github.com" + p, {
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "profile-stats",
      ...(TOKEN ? { Authorization: "Bearer " + TOKEN } : {}),
    },
  });
  if (res.status === 409) return []; // empty repo: no commits yet
  if (!res.ok) throw new Error(`${res.status} ${p}`);
  return res.json();
}

async function reposOf(owner) {
  const repos = [];
  for (let page = 1; ; page++) {
    const batch = await api(`/users/${owner}/repos?type=owner&per_page=100&page=${page}`);
    repos.push(...batch);
    if (batch.length < 100) return repos;
  }
}

// GitHub's own list, so copies of a project made by strangers aren't in it.
// GraphQL needs a token; the workflow has one.
async function contributedRepos() {
  const { data, errors } = await api("/graphql", {
    query: `query($u:String!){user(login:$u){repositoriesContributedTo(first:100,privacy:PUBLIC,
      includeUserRepositories:true,contributionTypes:[COMMIT,PULL_REQUEST]){
      nodes{name full_name:nameWithOwner private:isPrivate description}}}}`,
    variables: { u: USER },
  });
  if (errors) throw new Error(errors[0].message);
  return data.user.repositoriesContributedTo.nodes;
}

async function publicRepos() {
  const repos = (await Promise.all([contributedRepos(), ...OWNERS.map(reposOf)])).flat();
  const unique = new Map(repos.map((r) => [r.full_name, r]));
  return [...unique.values()].filter((r) =>
    !r.private && !SKIP.includes(r.full_name) && !SKIP.includes(r.full_name.split("/")[0]));
}

// Sorted by your own latest commit, not by last push: that ignores bots, other
// people's work, and forks you never changed.
async function recentProjects() {
  const projects = await Promise.all((await publicRepos()).map(async (r) => {
    const [last] = await api(`/repos/${r.full_name}/commits?author=${USER}&per_page=1`);
    return { name: r.name, url: `https://github.com/${r.full_name}`, note: NOTES[r.name] || r.description || "", date: last?.commit.author.date };
  }));
  return newest(projects);
}

// A project and your fork of it share a name: only the newer one is kept.
export function newest(projects, count = RECENT) {
  return projects
    .filter((p) => p.date)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .filter((p, i, all) => all.findIndex((q) => q.name === p.name) === i)
    .slice(0, count);
}

// Like ls -l: "Dec 27" for the last six months, "Oct 2025" before that.
export function fmtDate(date, now = new Date()) {
  const d = new Date(date);
  const recent = now - d < 183 * 864e5;
  return d.toLocaleDateString("en-US", {
    month: "short", timeZone: "UTC", ...(recent ? { day: "2-digit" } : { year: "numeric" }),
  });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clip = (s, max) => (s.length > max ? s.slice(0, max - 3).trimEnd() + "..." : s);
const longest = (list) => Math.max(0, ...list.map((s) => s.length));

// GitHub shows an SVG as a picture, so links inside it don't work. The card is
// therefore cut into strips, stacked by the README: one per project, each with
// its own link. Returns [[file name, svg], ...] from top to bottom.
export function render({ name, location, projects }, theme = THEMES.dark, now = new Date()) {
  const { BG, BAR_BG, FG, DIM, HI } = theme;
  const strips = [];
  let parts = [], from = 0;
  const cut = (file, to) => { strips.push({ file, from, to, body: parts.join("") }); parts = []; from = to; };
  const text = (x, y, s, fill = FG, weight = "normal", more = "") =>
    parts.push(`<text x="${x}" y="${y}" fill="${fill}" font-weight="${weight}"${more}>${esc(s)}</text>`);
  const prompt = (y, cmd) => { text(L, y, "$", DIM); text(L + 16, y, cmd, HI); };

  const dates = projects.map((p) => fmtDate(p.date, now));
  const nameX = Math.round(L + (longest(dates) + 2) * CH);
  const noteX = Math.round(nameX + (longest(projects.map((p) => p.name)) + 2) * CH);

  text(L, 23, "[x]");
  text(W / 2, 23, `${USER}@github: ~`, FG, "normal", ' text-anchor="middle"');
  // Day only: a run that finds nothing new makes the same files, so nothing is committed.
  text(W - 24, 23, "updated " + now.toISOString().slice(0, 10), DIM, "normal", ' text-anchor="end" font-size="12"');

  let y = 66;
  prompt(y, "whoami");
  text(L, y += LH, [name || USER, location].filter(Boolean).join(", "), HI, "bold");
  for (const s of ABOUT) text(L, y += LH, s);

  prompt(y += LH * 2, "ls -lt projects/");
  cut("card-top", y + 7);
  projects.forEach((p, i) => {
    y += LH;
    text(L, y, dates[i], DIM);
    text(nameX, y, p.name, HI, "bold", ' text-decoration="underline"');
    text(noteX, y, clip(p.note, Math.floor((W - L - noteX) / CH)));
    cut(fileOf(p), y + 7);
  });

  for (const [dir, names] of [["skills/", SKILLS], ["skills/tech-native/", TECH]]) {
    prompt(y += LH * 2, "ls " + dir);
    y += LH;
    let x = L;
    for (const s of names) {
      text(Math.round(x), y, s, HI, "bold");
      x += (s.length + 3) * CH;
    }
  }

  text(L, y += LH * 2, "$", DIM);
  parts.push(`<rect x="${L + 16}" y="${y - 13}" width="9" height="16" fill="${FG}"><animate attributeName="opacity" values="1;1;0;0" dur="1.2s" repeatCount="indefinite"/></rect>`);
  const h = y + 24;
  cut("card-bottom", h);

  // Every strip draws the whole frame; its viewBox shows only its own part.
  const frame = `<rect x="1" y="1" width="${W - 2}" height="${h - 2}" rx="6" fill="${BG}" stroke="${FG}" stroke-width="1.5"/>` +
    `<path d="M1 34 V7 a6 6 0 0 1 6 -6 H${W - 7} a6 6 0 0 1 6 6 V34 Z" fill="${BAR_BG}" stroke="${FG}" stroke-width="1.5"/>`;
  return strips.map(({ file, from, to, body }) => [file,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${to - from}" viewBox="0 ${from} ${W} ${to - from}" font-family="${FONT}" font-size="14">${frame}${body}</svg>`]);
}

// Named after the project, so an image GitHub still has cached never gets another project's link.
const fileOf = (p) => "project-" + p.name;

// Replaces only what is between the two markers in the README.
// align="left" stacks the strips without gaps, also on phones.
const START = "<!-- card:start -->", END = "<!-- card:end -->";
export function readme(old, { name, location, projects }) {
  const a = old.indexOf(START), b = old.indexOf(END);
  if (a < 0 || b < a) throw new Error(`README.md needs ${START} and ${END}`);
  const strip = (file, href, alt) => `<a href="${esc(href)}"><picture>` +
    ["dark", "light"].map((m) => `<source media="(prefers-color-scheme: ${m})" srcset="./stats/${file}-${m}.svg" />`).join("") +
    `<img align="left" width="100%" src="./stats/${file}-dark.svg" alt="${esc(alt)}" /></picture></a>`;
  const list = (names) => names.map((s) => s.replace("/", "")).join(", ");
  const card = [
    strip("card-top", SITE, `${[name || USER, location].filter(Boolean).join(", ")}. ${ABOUT.join(" ")} My latest projects:`),
    ...projects.map((p) => strip(fileOf(p), p.url, p.note ? `${p.name}: ${p.note}` : p.name)),
    strip("card-bottom", SITE, `Skills: ${list(SKILLS)}. Tech native: ${list(TECH)}.`),
  ];
  return old.slice(0, a) + [START, "<div>", ...card, "</div>", ""].join("\n") + old.slice(b);
}

async function main() {
  const [user, projects] = await Promise.all([api(`/users/${USER}`), recentProjects()]);
  if (!projects.length) throw new Error("no projects found, keeping the old card");
  const data = { name: user.name, location: user.location, projects };
  const page = readme(fs.readFileSync("README.md", "utf8").replace(/\r\n/g, "\n"), data);
  fs.mkdirSync(OUT, { recursive: true });
  // Images of projects that drop off the list stay: GitHub keeps serving a saved
  // copy of the old README for a while, and it still points at them.
  for (const [mode, theme] of Object.entries(THEMES)) {
    for (const [file, svg] of render(data, theme)) fs.writeFileSync(path.join(OUT, `${file}-${mode}.svg`), svg);
  }
  fs.writeFileSync("README.md", page);
  console.error(`Wrote terminal card for ${USER}: ${projects.map((p) => p.name).join(", ")}`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("stats.mjs")) await main();

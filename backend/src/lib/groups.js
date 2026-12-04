// Project groups: ~/sceneclaw-studio/group_config.json maps projects to groups (project.json is never touched).
//   { "version": 1, "groups": [{ "id": "course-1", "name": "Course 1", "projects": ["intro", "lesson-1"] }] }
// Order of `projects` = tab order. Projects not listed anywhere are "ungrouped". Missing projects are dropped on read.
import path from 'node:path';
import { config } from '../config.js';
import { readJson, writeJson, slug } from './fsx.js';
import { listProjects } from './storage.js';

const file = () => path.join(config.home, 'group_config.json');
const bad = (m) => Object.assign(new Error(m), { status: 400 });

// Normalise: valid shape, unique group ids, one group per project (first wins), only existing projects.
function clean(raw, existing) {
  const seen = new Set(); const ids = new Set();
  const groups = (Array.isArray(raw?.groups) ? raw.groups : []).map((g) => {
    let id = slug(g?.id || g?.name || 'group'); while (ids.has(id)) id += '-2'; ids.add(id);
    const projects = (Array.isArray(g?.projects) ? g.projects : []).filter((p) => typeof p === 'string' && existing.has(p) && !seen.has(p) && seen.add(p));
    return { id, name: String(g?.name || id).trim() || id, projects };
  });
  return { version: 1, groups, ungrouped: [...existing].filter((p) => !seen.has(p)) };
}

export function readGroups() {
  const existing = new Set(listProjects().map((p) => p.id));
  const raw = readJson(file(), { groups: [] });
  const out = clean(raw, existing);
  if (JSON.stringify(raw.groups || []) !== JSON.stringify(out.groups)) save(out); // drop deleted projects / fix bad data
  return out;
}

function save(c) { writeJson(file(), { version: 1, groups: c.groups }); }

export function writeGroups(body) {
  if (!Array.isArray(body?.groups)) throw bad('groups array required');
  const out = clean(body, new Set(listProjects().map((p) => p.id)));
  save(out); return out;
}

// Move a project into a group (null = ungrouped), placed after `after` (a project id) or at the end.
export function assignProject(project, group, after) {
  const c = readGroups();
  if (!c.ungrouped.concat(...c.groups.map((g) => g.projects)).includes(project)) throw bad('Unknown project');
  c.groups.forEach((g) => { g.projects = g.projects.filter((p) => p !== project); });
  if (group != null) {
    const g = c.groups.find((x) => x.id === group); if (!g) throw bad('Unknown group');
    const i = after ? g.projects.indexOf(after) : -1;
    g.projects.splice(i < 0 ? g.projects.length : i + 1, 0, project);
  }
  save(c); return readGroups();
}

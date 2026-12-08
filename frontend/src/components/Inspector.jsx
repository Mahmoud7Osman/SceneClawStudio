import React from 'react';
import { settingsSections } from '../lib/registry.js';
import { isAttachment, isTool, parentOf } from '../lib/graph.js';
import AgentTargets from './sections/AgentTargets.jsx';
import SwitchType from './sections/SwitchType.jsx';

export default function Inspector({ project, node, update, ...ctx }) {
  const base = settingsSections[node.type] || settingsSections.video;
  const par = isAttachment(node) ? parentOf(project.nodes, project.edges, node.id) : null; const toolInput = isAttachment(node) && isTool(par); // ToolBox inputs (VoiceBox, Transcribe, Research, Autocut, Context from web), and a Filter with the media under it (rendering inputs), are not routed to agents
  const withAgents = isAttachment(node) && !toolInput ? [...base, { id: 'agents', title: 'Send to agents', Component: AgentTargets }] : base; // every attachment can be routed
  const sections = ctx.switchNode && ['prompt', 'context', 'variable'].includes(node.type) ? [...withAgents, { id: 'switch', title: 'Switch node type', Component: SwitchType }] : withAgents; // text nodes can turn into each other
  return sections.map(({ id, title, Component }) => (
    <details key={`${node.id}:${id}`} open><summary>{title}</summary>
      <Component project={project} node={node} update={update} {...ctx} />
    </details>
  ));
}

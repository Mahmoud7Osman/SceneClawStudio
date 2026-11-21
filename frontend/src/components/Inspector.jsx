import React from 'react';
import { settingsSections } from '../lib/registry.js';
import { isAttachment, isTool, parentOf } from '../lib/graph.js';
import AgentTargets from './sections/AgentTargets.jsx';

export default function Inspector({ project, node, update, ...ctx }) {
  const base = settingsSections[node.type] || settingsSections.video;
  const toolInput = isAttachment(node) && isTool(parentOf(project.nodes, project.edges, node.id)); // inputs of any ToolBox node (VoiceBox, Transcribe, Research, Autocut, Context from web) are not routed to agents
  const sections = isAttachment(node) && !toolInput ? [...base, { id: 'agents', title: 'Send to agents', Component: AgentTargets }] : base; // every attachment can be routed
  return sections.map(({ id, title, Component }) => (
    <details key={id} open><summary>{title}</summary>
      <Component project={project} node={node} update={update} {...ctx} />
    </details>
  ));
}

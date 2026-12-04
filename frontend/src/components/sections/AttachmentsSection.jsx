import React from 'react';
import Icon from '../Icon.jsx';
import { ATTACH_ICON, ATTACH_LABEL, PARENTS, attachSummary, attachmentsOf, parentType } from '../../lib/graph.js';

// What is attached to this video / transition node, and one-click ways to add more.
export default function AttachmentsSection({ project, node, selectNode, addAttachment }) {
  const atts = attachmentsOf(project.nodes, project.edges, node.id);
  const allowed = Object.keys(PARENTS).filter((t) => PARENTS[t].includes(parentType(node)));
  return (<>
    <div className="muted small">{node.type === 'start' ? 'Prompts, examples, assets and skills attached to Start are shared with EVERY node. Anything attached to a video or transition node stays private to that node.' : 'Prompt, examples, assets, skills and audio are separate nodes connected to this one (or add them here). They reach only this node; to share with every node, attach them to Start.'}</div>
    <ul className="cards">{atts.map((a) => (<li key={a.id} className="clickable" onClick={() => selectNode(a.id)}>
      <span><Icon name={ATTACH_ICON[a.type]} /></span><b className="small">{ATTACH_LABEL[a.type]}</b><span className="grow small muted ellipsis">{attachSummary(a)}</span></li>))}
      {!atts.length && <li className="muted small">Nothing attached yet.</li>}</ul>
    <div className="row">{allowed.map((t) => <button key={t} className="mini" onClick={() => addAttachment(t, node.id)}><Icon name={ATTACH_ICON[t]} /> + {ATTACH_LABEL[t]}</button>)}</div>
  </>);
}

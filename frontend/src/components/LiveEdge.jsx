import React, { useContext } from 'react';
import { BaseEdge, getBezierPath } from '@xyflow/react';
import { RerouteCtx, routedPath } from '../lib/reroute.js';

// Every wire on the canvas. Same bezier as React Flow's default edge, plus a glowing "comet" that travels along it when something
// actually flows through it (data._fire: 'trigger' = a trigger fired, 'fail' = On Fail fired, 'data' = a value / file / input moved).
export default function LiveEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerStart, markerEnd, style, interactionWidth, data }) {
  const rr = useContext(RerouteCtx); // drawn through Rerouters (edge.data.via) when it has any; otherwise the usual bezier
  const path = (data?.via?.length && routedPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition }, data.via, id, rr)) || getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })[0];
  const f = data?._fire;
  return (<>
    <BaseEdge id={id} path={path} markerStart={markerStart} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth} />
    {f && <g key={f.key} className={`edge-comet ${f.kind}`}>
      <path d={path} className="edge-comet-trail" />
      <circle r="6"><animateMotion dur="0.8s" repeatCount="3" path={path} fill="freeze" /></circle>
    </g>}
  </>);
}

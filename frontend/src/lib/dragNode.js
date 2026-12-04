// A node dragged from the "+ Nodes" drawer onto the canvas: { run(at) } where at = { pos (flow position), hit (id of the node it was dropped on) }.
export const NODE_DRAG = 'application/x-sceneclaw-node';
let current = null;
export const setDrag = (d) => { current = d; };
export const getDrag = () => current;

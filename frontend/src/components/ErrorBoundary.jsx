import React from 'react';
import { clientLog } from '../lib/clientlog.js';

// Keeps one failing component from blanking the whole app. `compact` = small inline message (used around the preview).
export default class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { try { clientLog('error', `ErrorBoundary: ${error?.stack || error}\n${info?.componentStack || ''}`); } catch { /* ignore */ } }
  render() {
    const { error } = this.state; if (!error) return this.props.children;
    const retry = () => this.setState({ error: null });
    if (this.props.compact) return <div className="err small pre">Something went wrong here: {String(error.message || error)} <a onClick={retry}>retry</a></div>;
    return (<div className="center" style={{ flexDirection: 'column', gap: 12, padding: 24, textAlign: 'center' }}>
      <b>SceneClaw hit an error</b><div className="err pre" style={{ maxWidth: 640 }}>{String(error.message || error)}</div>
      <div className="row"><button className="primary" onClick={() => location.reload()}>Reload</button><button onClick={retry}>Try again</button></div>
      <div className="muted small">Details are in logs/sceneclaw.jsonl in your SceneClaw data folder (~/sceneclaw-studio)</div></div>);
  }
}

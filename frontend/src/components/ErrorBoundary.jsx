import { Component } from 'react';
import { translate } from '../i18n';

/**
 * Catches render errors in its subtree so one broken component shows a
 * message instead of unmounting the whole app. Pass `resetKey` to clear
 * the error automatically when it changes.
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error, info) {
    console.error(`[ErrorBoundary${this.props.label ? `: ${this.props.label}` : ''}]`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-200">
        <p className="font-bold text-red-100">
          {this.props.label ? translate('errorBoundary.failedToLoad', { label: this.props.label }) : translate('errorBoundary.somethingWrong')}
        </p>
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-xs text-red-300/80">
          {String(error?.message || error)}
        </pre>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-lg bg-red-500/20 px-3 py-1.5 text-xs font-bold text-red-100 hover:bg-red-500/30"
          >
            {translate('errorBoundary.tryAgain')}
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold text-gray-200 hover:bg-white/20"
          >
            {translate('errorBoundary.reloadApp')}
          </button>
        </div>
      </div>
    );
  }
}

import { Component, type ErrorInfo, type ReactNode } from 'react'

type State = { crashed: boolean }

/** Prevents a render error from blanking the whole application. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { crashed: false }

  static getDerivedStateFromError(): State {
    return { crashed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // No technical detail is rendered to the user.
    console.error('Application error', error, info.componentStack)
  }

  render() {
    if (!this.state.crashed) return this.props.children
    return (
      <div className="error-boundary" role="alert">
        <div className="card">
          <h1>Something went wrong</h1>
          <p className="muted">This page could not be displayed. Reload the page or return to your workspace.</p>
          <div className="shortcuts">
            <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
            <a href="/">Go to workspace</a>
          </div>
        </div>
      </div>
    )
  }
}

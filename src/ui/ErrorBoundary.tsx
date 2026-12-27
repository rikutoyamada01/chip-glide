import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AppLogger } from '../observability';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

const boundaryLogger = new AppLogger();

/**
 * Top-level React ErrorBoundary so unexpected runtime rendering failures never leave
 * the user with a blank screen and always record a sanitized structured error log.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    boundaryLogger.error('ui', 'uncaught_render_error', {
      errorName: error.name,
      hasComponentStack: Boolean(info.componentStack),
    });
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="lobby-root" role="alert">
          <div className="lobby-card">
            <div className="lobby-brand">
              <h1>CHIP GLIDE</h1>
              <p className="lobby-subtitle">予期しないエラーが発生しました</p>
            </div>
            <p className="panel-desc" style={{ marginBottom: 14 }}>
              画面の描画中に問題が発生しました。再読み込みすると前回の卓状態から復帰できます。
            </p>
            <button
              className="btn-primary btn-large"
              style={{ width: '100%' }}
              onClick={() => window.location.reload()}
            >
              画面を再読み込みする
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

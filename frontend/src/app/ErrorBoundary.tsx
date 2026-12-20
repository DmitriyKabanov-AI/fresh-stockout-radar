import { Component, type ReactNode } from 'react';
import { Button, Message } from '../components/ui';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Message title="Раздел не открылся" action={<Button variant="primary" onClick={() => window.location.reload()}>Обновить страницу</Button>}>
        {this.state.error.message}
      </Message>
    );
  }
}

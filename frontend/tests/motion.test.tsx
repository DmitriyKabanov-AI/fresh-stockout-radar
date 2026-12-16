import { render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { describe, expect, it } from 'vitest';
import { AnimatedNumber } from '@/components/AnimatedNumber';
import { RiskBadge } from '@/components/RiskBadge';
import { fmt } from '@/lib/format';
import { renderRoute } from './utils';

const setReduced = (v: boolean) =>
  (globalThis as unknown as { __setReducedMotion: (v: boolean) => void }).__setReducedMotion(v);

describe('reduced motion', () => {
  it('AnimatedNumber shows the final value immediately when reduced motion is on', () => {
    setReduced(true);
    render(
      <MotionConfig reducedMotion="user">
        <AnimatedNumber value={4021} format={fmt.int} />
      </MotionConfig>,
    );
    const el = screen.getByLabelText('4,021');
    expect(el).toHaveTextContent('4,021');
    setReduced(false);
  });

  it('AnimatedNumber starts from 0 when motion is allowed, but keeps the final value accessible', () => {
    setReduced(false);
    render(<AnimatedNumber value={4021} format={fmt.int} />);
    const el = screen.getByLabelText('4,021');
    expect(el.textContent).not.toBe('4,021');
  });

  it('sets data-reduced-motion on <html> so CSS pulses stop', async () => {
    setReduced(true);
    renderRoute('/about');
    await screen.findByRole('heading', { name: 'About' });
    expect(document.documentElement.getAttribute('data-reduced-motion')).toBe('true');
    setReduced(false);
  });

  it('pulse marker only for items at or above P*', () => {
    const { rerender } = render(<RiskBadge prob={0.4} pStar={0.17} />);
    expect(screen.getByTestId('pulse')).toBeInTheDocument();
    rerender(<RiskBadge prob={0.1} pStar={0.17} />);
    expect(screen.queryByTestId('pulse')).toBeNull();
  });
});

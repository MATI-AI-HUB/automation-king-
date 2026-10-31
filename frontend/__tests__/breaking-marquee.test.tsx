import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BreakingMarquee } from '../components/breaking-marquee';

describe('BreakingMarquee accessibility and motion', () => {
  it('renders a focusable region that pauses on hover/focus and respects reduced motion', () => {
    const html = renderToStaticMarkup(<BreakingMarquee locale="en" />);
    expect(html).toContain('role="region"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('group-hover:[animation-play-state:paused]');
    expect(html).toContain('group-focus-within:[animation-play-state:paused]');
    expect(html).toContain('motion-reduce:animate-none');
    expect(html).toContain('Banglar Voice is running an experimental broadcast powered by AI automation.');
  });
});

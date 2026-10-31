import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NewsletterCta } from '../components/newsletter-cta';

describe('NewsletterCta', () => {
  it('renders a bilingual accessible email control and an off-screen bot honeypot', () => {
    const html = renderToStaticMarkup(<NewsletterCta locale="en" />);
    expect(html).toContain('The morning briefing');
    expect(html).toContain('name="email"');
    expect(html).toContain('autoComplete="email"');
    expect(html).toContain('name="website"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('tabindex="-1"');
  });

  it('renders Bengali newsletter copy without exposing the honeypot to assistive technology', () => {
    const html = renderToStaticMarkup(<NewsletterCta locale="bn" />);
    expect(html).toContain('নিউজলেটার');
    expect(html).toContain('ইমেইল ঠিকানা');
    expect(html).toContain('aria-hidden="true"');
  });
});

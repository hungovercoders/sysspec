// The implement and consume journeys, said once in journeys.json. The two
// pages that show them read it here, so neither can say something the
// other does not.
import journeys from './journeys.json';

export interface Step {
  title: string;
  /** A command to run, shown under the heading. */
  command?: string;
  text: string;
  /** The step that lists what `verify` checks. */
  checks?: boolean;
}

export interface Check {
  /** The name `sysspec verify` prints for it. */
  label: string;
  title: string;
  /** Its page under sysspec.dev/gates/, where it has one. */
  page?: string;
  text: string;
}

export interface Journey {
  skill: string;
  steps: Step[];
  checks: Check[];
}

export const journey = (name: 'implement' | 'consume'): Journey => journeys[name];

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Prose with `code` in backticks, as HTML. */
export const inline = (text: string) => escape(text).replace(/`([^`]+)`/g, '<code>$1</code>');

/** The numbered headings of a journey, for the page and its "On this page". */
export const headingsOf = (steps: Step[]) =>
  steps.map((step, i) => {
    const text = `${i + 1}. ${step.title}`;
    const slug = text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return { depth: 2, slug, text };
  });

export const gatePage = (check: Check) => `https://sysspec.dev/gates/${check.page}/`;

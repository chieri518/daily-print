"use client";

import Link from "next/link";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { makeQuickPaper } from "../actions";
import { MOST_EXTRAS, MOST_TOPICS, QUICK_EXTRAS, QUICK_TOPICS } from "@/lib/quick-pages";
import type { Section } from "@/lib/settings";
import { browserTimeZone } from "@/lib/today";

// Demo day: a guest's paper on one screen. They name it, give their city and tap what they want to read; the pages are
// laid out for them (lib/quick-pages.ts) and the paper starts. The full page editor is a link away.
export function QuickSetup({ name, location }: { name: string; location: string }) {
  const [chosen, setChosen] = useState(["Local News", "World", "Tech", "Comic Strip", "Word of the Day", "Sudoku"]);
  const toggle = (title: string) =>
    setChosen(chosen.includes(title) ? chosen.filter((t) => t !== title) : [...chosen, title]);
  const topics = QUICK_TOPICS.filter((s) => chosen.includes(s.title)).length;

  return (
    <form
      className="quick"
      action={(form) => {
        form.set("timeZone", browserTimeZone());
        return makeQuickPaper(form);
      }}
    >
      <label>
        Paper name
        <input name="name" defaultValue={name} required maxLength={60} />
      </label>
      <label>
        <span>
          Your city <span className="muted">(for local news and the weather)</span>
        </span>
        <input name="location" defaultValue={location} required maxLength={100} />
      </label>
      <Choices legend="What do you want to read?" most={MOST_TOPICS} sections={QUICK_TOPICS} chosen={chosen} toggle={toggle} />
      <Choices legend="Puzzles and fun" most={MOST_EXTRAS} sections={QUICK_EXTRAS} chosen={chosen} toggle={toggle} />
      <Submit ready={topics > 0} />
      <Link href="/customize?layout=1" className="muted">
        Or lay out the pages yourself
      </Link>
    </form>
  );
}

// Sections to tap on and off, up to `most` of them.
function Choices(props: {
  legend: string;
  most: number;
  sections: Section[];
  chosen: string[];
  toggle: (title: string) => void;
}) {
  const full = props.sections.filter((s) => props.chosen.includes(s.title)).length >= props.most;
  return (
    <fieldset className="choices">
      <legend>
        {props.legend} <span className="muted">(up to {props.most})</span>
      </legend>
      {props.sections.map((s) => {
        const on = props.chosen.includes(s.title);
        return (
          <label key={s.title} className="choice">
            <input
              type="checkbox"
              name="section"
              value={s.title}
              checked={on}
              disabled={!on && full}
              onChange={() => props.toggle(s.title)}
            />
            {s.title}
          </label>
        );
      })}
    </fieldset>
  );
}

function Submit({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className="button" disabled={pending || !ready}>
      {pending ? "Starting your paper…" : ready ? "Make my paper" : "Choose a topic to read"}
    </button>
  );
}

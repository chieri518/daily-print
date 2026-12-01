import { signIn, startGuest } from "./actions";
import { CyclingName } from "./client";
import { FeaturePreview } from "./customize/parts";
import { demo } from "@/lib/demo";
import { today } from "@/lib/today";

// The page signed-out visitors see.
export function Landing() {
  return (
    <div className="landing">
      <section className="hero">
        <div>
          <h1>Your own newspaper, every morning.</h1>
          <p>
            Your AI agent reads the news and writes a paper that&apos;s yours alone: your topics, your city, your
            puzzles. A few pages that end, so you know what matters today and can stop.
          </p>
          {demo ? <GuestForm /> : <SignIn />}
        </div>
        <MiniFrontPage />
      </section>

      <section>
        <h2>How it works</h2>
        <ol className="steps">
          <li>
            <b>Choose what you read.</b> Pick topics, your city and puzzles like the crossword and sudoku, and lay
            them out on the pages.
          </li>
          <li>
            <b>Your AI agent writes it.</b> It researches each section on the web and writes every story to fit its
            space, with its sources.
          </li>
          <li>
            <b>Read it, and you&apos;re done.</b> Turn the pages on screen, or print the PDF and read it over
            breakfast.
          </li>
        </ol>
      </section>

      <section>
        <h2>A paper, not a feed</h2>
        <ul className="points">
          <li>
            <b>A newspaper unlike others.</b> It&apos;s written for one reader: you. Your AI agent learns what you
            care about and what you already know, so it skips what you&apos;ve read, tells you what&apos;s new and
            follows up on the stories you follow.
          </li>
          <li>
            <b>Media unlike others.</b> Feeds compete for your attention and never end. This paper does: a few pages,
            no streaks, no endless &ldquo;more&rdquo;. Finish it, and you&apos;re caught up.
          </li>
        </ul>
      </section>

      {!demo && <SignIn />}
    </div>
  );
}

function SignIn() {
  return (
    <form action={signIn}>
      <button className="button">Sign in with Google</button>
    </form>
  );
}

// Demo day (see lib/demo.ts): the visitor's name and email, then their own paper, with no Google account.
function GuestForm() {
  return (
    <div className="guest">
      <form action={startGuest} className="guest-form">
        <label>
          Your name
          <input name="name" required maxLength={100} autoComplete="name" />
        </label>
        <label>
          Email <span className="muted">(we&apos;ll tell you when Daily Print opens)</span>
          <input name="email" type="email" required maxLength={200} autoComplete="email" />
        </label>
        <button className="button">Make my paper</button>
      </form>
      <form action={signIn}>
        <button className="link muted">or sign in with Google</button>
      </form>
    </div>
  );
}

// A sketch of a front page, to show what a paper looks like.
function MiniFrontPage() {
  return (
    <div className="mini-paper" aria-hidden>
      <div className="mini-masthead">
        <CyclingName />
      </div>
      <div className="mini-meta">
        <span>{today().date}</span>
      </div>
      <FeaturePreview kind="weather" />
      <h3>Good morning. Here&apos;s what happened while you slept.</h3>
      <div className="mini-columns">
        <span />
        <span />
        <span />
      </div>
      <div className="mini-bottom">
        <div>
          <b>Sudoku</b>
          <FeaturePreview kind="sudoku" />
        </div>
        <div>
          <b>Word of the Day</b>
          <FeaturePreview kind="wordOfTheDay" />
          <span className="mini-lines" />
        </div>
      </div>
    </div>
  );
}

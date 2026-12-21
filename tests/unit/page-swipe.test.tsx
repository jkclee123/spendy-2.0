// @vitest-environment jsdom

import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePageSwipe } from "@/hooks/usePageSwipe";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal("innerWidth", 400);
  const onDrag = vi.fn();
  const onEnd = vi.fn();
  const onNavClick = vi.fn();
  function Surface({ enabled }: { enabled: boolean }) {
    const swipe = usePageSwipe({ enabled, onDrag, onEnd });
    return (
      <div {...swipe}>
        <h1>Page heading</h1>
        <nav data-page-swipe-nav>
          <a
            href="/charts"
            onClick={(event) => {
              event.preventDefault();
              onNavClick();
            }}
          >
            <span>Charts</span>
          </a>
        </nav>
        <div data-no-page-swipe>Swipeable row</div>
        <div data-draggable-item>Draggable row</div>
        <div role="dialog">Modal body</div>
        <button>Control</button>
        <a href="/transactions">Page link</a>
      </div>
    );
  }
  const { rerender } = render(<Surface enabled />);
  return {
    heading: screen.getByRole("heading"),
    tab: screen.getByText("Charts"),
    onDrag,
    onEnd,
    onNavClick,
    disable: () => rerender(<Surface enabled={false} />),
  };
}

function touch(x: number, y = 50, identifier = 1) {
  return { clientX: x, clientY: y, identifier };
}

function start(target: Element, x: number) {
  const event = createEvent.touchStart(target, { touches: [touch(x)] });
  Object.defineProperty(event, "timeStamp", { value: 100 });
  fireEvent(target, event);
}

function move(target: Element, x: number, y?: number) {
  return fireEvent.touchMove(target, { touches: [touch(x, y)] });
}

function end(target: Element, x: number, elapsed: number) {
  const event = createEvent.touchEnd(target, { touches: [], changedTouches: [touch(x)] });
  Object.defineProperty(event, "timeStamp", { value: 100 + elapsed });
  fireEvent(target, event);
}

describe("page swipe", () => {
  it("follows a horizontal drag and commits in either direction past half the screen", () => {
    const { heading, onDrag, onEnd } = setup();
    start(heading, 320);
    move(heading, 316);
    expect(onDrag).not.toHaveBeenCalled();
    expect(move(heading, 190)).toBe(false);
    expect(move(heading, 110)).toBe(false);
    end(heading, 110, 800);
    expect(onDrag.mock.calls).toEqual([[-130], [-210]]);
    expect(onEnd).toHaveBeenLastCalledWith(1);

    start(heading, 80);
    move(heading, 300);
    end(heading, 280, 800);
    expect(onDrag).toHaveBeenLastCalledWith(220);
    expect(onEnd).toHaveBeenLastCalledWith(-1);
  });

  it("commits a quick flick, but cancels a slow short drag or a swipe reversed before release", () => {
    const { heading, onEnd } = setup();
    start(heading, 320);
    move(heading, 245);
    end(heading, 245, 100);

    start(heading, 320);
    move(heading, 245);
    end(heading, 245, 400);

    start(heading, 320);
    move(heading, 100);
    move(heading, 240);
    end(heading, 240, 125);

    expect(onEnd.mock.calls).toEqual([[1], [0], [0]]);
  });

  it("leaves vertical scrolling, screen edges, row actions, and controls available", () => {
    const { heading, onDrag, onEnd } = setup();
    start(heading, 320);
    expect(move(heading, 316, 80)).toBe(true);
    expect(move(heading, 100, 80)).toBe(true);
    end(heading, 100, 300);

    for (const x of [12, 388]) {
      start(heading, x);
      expect(move(heading, 120)).toBe(true);
      end(heading, 120, 100);
    }

    for (const label of ["Swipeable row", "Draggable row", "Modal body", "Control", "Page link"]) {
      const target = screen.getByText(label);
      start(target, 320);
      expect(move(target, 100)).toBe(true);
      end(target, 100, 100);
    }
    expect(onDrag).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("cancels on multi-touch, browser cancellation, or becoming disabled", () => {
    const { heading, onEnd, disable } = setup();
    start(heading, 320);
    move(heading, 200);
    fireEvent.touchStart(document.body, { touches: [touch(200), touch(220, 50, 2)] });
    end(heading, 100, 100);

    start(heading, 320);
    move(heading, 100);
    fireEvent.touchCancel(heading);

    start(heading, 320);
    move(heading, 100);
    disable();
    end(heading, 100, 100);

    expect(onEnd.mock.calls).toEqual([[0], [0], [0]]);
  });

  it("suppresses a swipe click on the bottom navigation and allows taps and keyboard clicks", () => {
    const { tab, onNavClick, onEnd } = setup();
    start(tab, 320);
    move(tab, 100);
    end(tab, 100, 300);
    fireEvent.click(tab, { detail: 1 });
    expect(onNavClick).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledOnce();

    start(tab, 320);
    end(tab, 320, 80);
    fireEvent.click(tab, { detail: 1 });
    expect(onNavClick).toHaveBeenCalledOnce();

    start(tab, 320);
    move(tab, 270);
    end(tab, 270, 500);
    fireEvent.click(tab, { detail: 0 });
    expect(onNavClick).toHaveBeenCalledTimes(2);
  });
});

// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function Boom({ shouldThrow, message = '測試爆炸錯誤' }: { shouldThrow: boolean; message?: string }) {
  if (shouldThrow) {
    throw new Error(message);
  }
  return <div data-testid="healthy-child">正常渲染內容</div>;
}

function mount(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    rerender(nextUi: React.ReactElement) {
      act(() => {
        root.render(nextUi);
      });
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('ErrorBoundary', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('renders children normally when no error is thrown', () => {
    const view = mount(
      <ErrorBoundary>
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(view.container.querySelector('[data-testid="healthy-child"]')?.textContent).toBe('正常渲染內容');
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    view.unmount();
  });

  it('renders panel variant fallback by default with crisp accent-fg retry button and invokes onReset', () => {
    let shouldThrow = true;
    const onReset = vi.fn(() => {
      shouldThrow = false;
    });

    function Toggleable() {
      return <Boom shouldThrow={shouldThrow} message="Panel render crash" />;
    }

    const view = mount(
      <ErrorBoundary onReset={onReset}>
        <Toggleable />
      </ErrorBoundary>,
    );

    const alert = view.container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain('此區塊暫時無法顯示');
    expect(alert?.textContent).toContain('Panel render crash');
    // Default panel variant uses h-full container (not h-dvh or dialog)
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(view.container.firstElementChild?.className).toContain('h-full');

    const retryBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('重試'),
    ) as HTMLButtonElement;
    expect(retryBtn).toBeTruthy();
    expect(retryBtn.className).toContain('bg-[var(--accent)]');
    expect(retryBtn.className).toContain('text-[var(--accent-fg)]');
    expect(retryBtn.className).not.toContain('text-white');

    act(() => {
      retryBtn.click();
    });

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-testid="healthy-child"]')?.textContent).toBe('正常渲染內容');
    expect(view.container.querySelector('[role="alert"]')).toBeNull();

    view.unmount();
  });

  it('renders app variant with full viewport h-dvh wrapper and app-level copy', () => {
    const view = mount(
      <ErrorBoundary variant="app" title="自訂標題" description="自訂錯誤說明">
        <Boom shouldThrow={true} message="Fatal boot failure" />
      </ErrorBoundary>,
    );

    expect(view.container.firstElementChild?.className).toContain('h-dvh');
    expect(view.container.textContent).toContain('自訂標題');
    expect(view.container.textContent).toContain('自訂錯誤說明');
    expect(view.container.textContent).toContain('Fatal boot failure');
    // App variant does not render modal close button
    expect(
      Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('關閉'),
      ),
    ).toBeUndefined();

    view.unmount();
  });

  it('renders modal variant inside a dialog overlay and supports onClose callback', () => {
    const onClose = vi.fn();
    const view = mount(
      <ErrorBoundary variant="modal" onClose={onClose}>
        <Boom shouldThrow={true} message="Modal chunk failed" />
      </ErrorBoundary>,
    );

    const dialog = view.container.querySelector('[role="dialog"][aria-modal="true"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-label')).toBe('視窗載入失敗');
    expect(dialog?.textContent).toContain('Modal chunk failed');

    const closeBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('關閉'),
    ) as HTMLButtonElement;
    expect(closeBtn).toBeTruthy();

    act(() => {
      closeBtn.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  it('auto-resets error state when resetKey changes', () => {
    const view = mount(
      <ErrorBoundary resetKey="article-1">
        <Boom shouldThrow={true} message="Article 1 exploded" />
      </ErrorBoundary>,
    );

    expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(view.container.textContent).toContain('Article 1 exploded');

    view.rerender(
      <ErrorBoundary resetKey="article-2">
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );

    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="healthy-child"]')?.textContent).toBe('正常渲染內容');

    view.unmount();
  });

  it('falls back to default error message when thrown error has empty message', () => {
    function ThrowString(): React.ReactElement {
      throw '';
    }

    const view = mount(
      <ErrorBoundary>
        <ThrowString />
      </ErrorBoundary>,
    );

    expect(view.container.textContent).toContain('畫面渲染或模組載入時發生未預期的錯誤');
    view.unmount();
  });
});

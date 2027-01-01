// Routing Edit > Cut, Copy and Paste: text keeps the native clipboard, objects go to the build feature.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EDIT_COMMANDS, routeEditCommand, setObjectEditHandler, type EditCommand } from '../src/main/build/clipboard.ts';

function contents() {
  return { cut: vi.fn(), copy: vi.fn(), paste: vi.fn() };
}

function handler(fieldFocused = false, elsewhere = false) {
  return {
    run: vi.fn(async (_cmd: EditCommand) => {}),
    textFieldFocused: vi.fn(async () => fieldFocused),
    focusedElsewhere: vi.fn(() => elsewhere),
  };
}

afterEach(() => setObjectEditHandler(null));

describe('routeEditCommand', () => {
  it.each(EDIT_COMMANDS)('sends %s to webContents while canvas text has the caret', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler();
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: true, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });

  it.each(EDIT_COMMANDS)('sends %s to webContents while a text field has the focus', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler(true);
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });

  it.each(EDIT_COMMANDS)('with no object handler sends %s to webContents', async (cmd) => {
    // Arrange
    const wc = contents();
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
  });

  it('does nothing when no web contents has the focus and no handler is registered', async () => {
    // Act
    const to = await routeEditCommand('copy', { canvasText: false, contents: () => undefined });
    // Assert
    expect(to).toBe('none');
  });

  it.each(EDIT_COMMANDS)('gives %s to a registered object handler when no text has the focus', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler(false);
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('object');
    expect(h.run).toHaveBeenCalledWith(cmd);
    expect(wc[cmd]).not.toHaveBeenCalled();
  });

  it.each(EDIT_COMMANDS)('sends %s to webContents while another app window has the focus', async (cmd) => {
    // Arrange
    const wc = contents();
    const h = handler(false, true);
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand(cmd, { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc[cmd]).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });

  it('sends the command to webContents when the text focus query fails', async () => {
    // Arrange
    const wc = contents();
    const h = { ...handler(), textFieldFocused: vi.fn(async () => { throw new Error('window closing'); }) };
    setObjectEditHandler(h);
    // Act
    const to = await routeEditCommand('paste', { canvasText: false, contents: () => wc });
    // Assert
    expect(to).toBe('contents');
    expect(wc.paste).toHaveBeenCalledOnce();
    expect(h.run).not.toHaveBeenCalled();
  });
});

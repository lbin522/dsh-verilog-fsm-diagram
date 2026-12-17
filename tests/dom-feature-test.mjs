// jsdom interaction tests for the new features: table mode, condition
// numbering and the all-diagrams view.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import vm from 'node:vm'

const nodeRequire = createRequire(import.meta.url)
const { JSDOM, VirtualConsole } = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/jsdom')
const React = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react@18.3.1/node_modules/react')
const ReactDOMClient = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/client')
const ReactDOM = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom')
const TestUtils = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/test-utils')
const act = React.act ?? TestUtils.act

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
})
const win = dom.window
globalThis.window = win
globalThis.document = win.document
Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true })
for (const name of ['HTMLElement', 'Element', 'Node', 'SVGElement', 'Event', 'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'Blob', 'File', 'getComputedStyle']) {
  globalThis[name] = win[name]
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let captured = null
win.__ModuleLoader__ = { load(entry) { captured = entry } }
const sandbox = {
  window: win,
  console,
  document: win.document,
  navigator: win.navigator,
  Blob: win.Blob,
  File: win.File,
  URL: win.URL,
  setTimeout: win.setTimeout,
  clearTimeout: win.clearTimeout,
}
vm.runInNewContext(source, sandbox)
const module = captured.factory((spec) => {
  if (spec === 'react') return React
  if (spec === 'react-dom') return ReactDOM
  throw new Error('unexpected require: ' + spec)
})
const registrations = []
module.apply({
  effect(fn) { fn(); return () => {} },
  locale: { register() { return () => {} }, bind() { return key => key } },
  slots: {
    inject(owner, callback) { callback() },
    register(options, Component) { registrations.push({ options, Component }); return () => {} },
  },
})
const Page = registrations.find((entry) => entry.options.name === 'main').Component
const internals = module.__internals
const SAMPLE = internals.sessionState.code
let hit = null
win.document.elementFromPoint = () => hit
const container = win.document.createElement('div')
win.document.body.appendChild(container)
let root = null
const mount = () => {
  root = ReactDOMClient.createRoot(container)
  act(() => { root.render(React.createElement(Page, { t: (key) => key })) })
}
const q = (selector) => container.querySelector(selector)
const qa = (selector) => [...container.querySelectorAll(selector)]
const byText = (selector, label) => qa(selector).find((element) => element.textContent.trim() === label)
const click = (element) => act(() => { element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true })) })
// The shipped React build in this jsdom environment does not run the native
// input change plugin; Simulate drives the same onChange handlers.
const setInput = (element, value) => {
  act(() => { TestUtils.Simulate.change(element, { target: { value } }) })
}
const setTextarea = (element, value) => {
  act(() => { TestUtils.Simulate.change(element, { target: { value } }) })
}
const svgMarkup = () => (q('.vfsm-canvas-inner') === null ? '' : q('.vfsm-canvas-inner').innerHTML)
const allSvgMarkup = () => qa('.vfsm-mini-canvas').map((element) => element.innerHTML).join('\n')
const pointer = (type, element, coords, modifiers) => act(() => {
  element.dispatchEvent(new win.PointerEvent(type, {
    bubbles: true, cancelable: true,
    clientX: coords === undefined ? 10 : coords.x,
    clientY: coords === undefined ? 10 : coords.y,
    pointerId: 1, button: 0,
    shiftKey: modifiers !== undefined && modifiers.shiftKey === true,
  }))
})

// ---------------------------------------------------------------------------
// Table mode
// ---------------------------------------------------------------------------
mount()
click(byText('.vfsm-seg-btn', 'modeTable'))
assert.ok(q('.vfsm-table-editor') !== null, 'table editor did not open')
assert.ok(svgMarkup().includes('data-state="IDLE"'), 'table diagram missing')
const rows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.equal(rows.length, 5, 'table should show the transitions of the imported code')
const inputs = rows[0].querySelectorAll('input')
assert.equal(inputs.length, 3)
setInput(inputs[2], 'DONE')
assert.ok(svgMarkup().includes('data-state="DONE"'), 'editing a row did not regenerate the diagram')
assert.ok(q('.vfsm-gen-code') !== null, 'generated Verilog panel should be open by default')
assert.ok(q('.vfsm-gen-code').textContent.includes('DONE'), 'generated Verilog did not pick up the edit')
assert.ok(q('.vfsm-gen-code').textContent.includes('input  wire start'), 'generated Verilog missing inferred condition port')

// add a row and import text
const before = qa('.vfsm-rows .vfsm-row').length
click(byText('.vfsm-row-actions .vfsm-btn', '+ addTransition'))
assert.equal(qa('.vfsm-rows .vfsm-row').length, before + 1, 'add transition did not append a row')
click(byText('.vfsm-row-actions .vfsm-btn', 'importText'))
setTextarea(q('.vfsm-import-text'), 'A -> B : go\nB -> C\nC,ready,B')
click(byText('.vfsm-import .vfsm-btn', 'importAction'))
assert.ok(svgMarkup().includes('data-state="A"'), 'imported state A missing')
assert.ok(svgMarkup().includes('data-state="C"'), 'imported state C missing')

// copy Verilog
let copiedText = null
Object.defineProperty(win.navigator, 'clipboard', {
  value: { writeText: async (value) => { copiedText = value } },
  configurable: true,
})
click(byText('.vfsm-gen-head .vfsm-btn', 'copyVerilog'))
await new Promise((resolve) => win.setTimeout(resolve, 0))
assert.ok(copiedText !== null && copiedText.includes('module fsm_demo'), 'copy did not write the generated Verilog')

// numbering toggle on the table diagram
click(byText('.vfsm-tools .vfsm-btn', 'labelNumber'))
assert.ok(svgMarkup().includes('class="vfsm-legend"'), 'numbering did not add a legend')
assert.ok(svgMarkup().includes('>1</text>'), 'numbering did not number the edges')
click(byText('.vfsm-tools .vfsm-btn', 'labelNumber'))
assert.ok(!svgMarkup().includes('class="vfsm-legend"'), 'legend must disappear when numbering is off')
console.log('table mode interaction: OK')

// ---------------------------------------------------------------------------
// All-diagrams view
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), `
module fsm_a (input clk, rst, go, output reg [1:0] s);
  localparam A0 = 2'd0, A1 = 2'd1;
  reg [1:0] sn;
  always @(posedge clk) if (rst) s <= A0; else s <= sn;
  always @(*) begin case (s) A0: sn = go ? A1 : A0; A1: sn = A0; endcase end
endmodule
module fsm_b (input clk, rst, go, output reg [1:0] t);
  localparam B0 = 2'd0, B1 = 2'd1;
  reg [1:0] tn;
  always @(posedge clk) if (rst) t <= B0; else t <= tn;
  always @(*) begin case (t) B0: tn = go ? B1 : B0; B1: tn = B0; endcase end
endmodule
`)
assert.equal(qa('.vfsm-tab').length, 2, 'expected one tab per FSM')
const allButton = byText('.vfsm-tools .vfsm-btn', 'viewAll')
assert.ok(allButton !== undefined, 'all-diagrams button missing for multiple FSMs')
click(allButton)
assert.ok(q('.vfsm-all-grid') !== null, 'all-diagrams grid missing')
assert.equal(qa('.vfsm-mini').length, 2, 'expected two mini diagrams')
assert.ok(allSvgMarkup().includes('data-state="A0"') && allSvgMarkup().includes('data-state="B0"'), 'mini diagrams incomplete')
const cardButtons = qa('.vfsm-mini-tools .vfsm-btn')
click(cardButtons.find((button) => button.textContent.trim() === 'fsmView'))
assert.ok(q('.vfsm-canvas-inner') !== null, 'view button did not return to the single diagram')
console.log('all-diagrams interaction: OK')

// ---------------------------------------------------------------------------
// Single-FSM mode hides the all button
// ---------------------------------------------------------------------------
setTextarea(q('.vfsm-code'), `
module only (input clk, rst, go, output reg [1:0] s);
  localparam A0 = 2'd0, A1 = 2'd1;
  reg [1:0] sn;
  always @(posedge clk) if (rst) s <= A0; else s <= sn;
  always @(*) begin case (s) A0: sn = go ? A1 : A0; A1: sn = A0; endcase end
endmodule
`)
assert.equal(byText('.vfsm-tools .vfsm-btn', 'viewAll'), undefined, 'all button must hide for a single FSM')
assert.equal(qa('.vfsm-tab').length, 0, 'no tabs for a single FSM')
console.log('single FSM mode: OK')

// ---------------------------------------------------------------------------
// Clicking one edge switches only that line between text and number
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), SAMPLE)
const toolbarButton = (label) => qa('.vfsm-tools .vfsm-btn').find((button) => button.textContent.trim() === label)
const findStartEdge = () => qa('.vfsm-edge').find((edge) => edge.textContent.includes('start'))
const first = findStartEdge()
assert.ok(first !== undefined, 'sample diagram missing the start edge')
hit = first
const transformBefore = q('.vfsm-canvas-inner').style.transform
pointer('pointerdown', q('.vfsm-canvas'))
pointer('pointerup', q('.vfsm-canvas'))
assert.equal(q('.vfsm-canvas-inner').style.transform, transformBefore,
  'switching one edge must keep the current zoom/pan')
let startEdge = findStartEdge()
assert.ok(startEdge !== undefined)
assert.ok(startEdge.textContent.includes('1'), 'clicking the edge did not switch it to its number')
assert.ok(q('.vfsm-legend') !== null, 'numbered edge should add a legend')
hit = startEdge
pointer('pointerdown', q('.vfsm-canvas'))
pointer('pointerup', q('.vfsm-canvas'))
startEdge = findStartEdge()
assert.ok(startEdge !== undefined && startEdge.textContent.includes('start'), 'second click did not restore the text')
assert.equal(q('.vfsm-legend'), null, 'legend should disappear when no edge is numbered')
// The global switch still works and resets the per-edge override.
const transformBeforeGlobal = q('.vfsm-canvas-inner').style.transform
click(toolbarButton('labelNumber'))
assert.equal(q('.vfsm-canvas-inner').style.transform, transformBeforeGlobal,
  'global label switch must keep the current zoom/pan')
assert.ok(q('.vfsm-legend') !== null, 'global numbering did not switch every edge')
assert.ok(findStartEdge().textContent.includes('1'), 'global numbering did not number the edge')
click(toolbarButton('labelNumber'))
assert.equal(q('.vfsm-legend'), null)
console.log('edge label toggle interaction: OK')

// ---------------------------------------------------------------------------
// Dragging an edge bends its route without changing the zoom; reset restores it
// ---------------------------------------------------------------------------
const dragEdgeGroup = findStartEdge()
const dragLine = () => {
  const group = findStartEdge()
  return group === undefined ? null : group.querySelector('.vfsm-edge-line')
}
assert.ok(dragLine() !== null)
const pathBefore = dragLine().getAttribute('d')
const transformBeforeDrag = q('.vfsm-canvas-inner').style.transform
hit = dragEdgeGroup
pointer('pointerdown', q('.vfsm-canvas'), { x: 60, y: 120 })
pointer('pointermove', q('.vfsm-canvas'), { x: 120, y: 190 })
pointer('pointerup', q('.vfsm-canvas'), { x: 120, y: 190 })
assert.notEqual(dragLine().getAttribute('d'), pathBefore, 'dragging an edge did not move its route')
assert.equal(q('.vfsm-canvas-inner').style.transform, transformBeforeDrag, 'edge drag changed the zoom')
assert.ok(findStartEdge().textContent.includes('start'), 'edge drag must not toggle the label')
click(toolbarButton('resetRoutes'))
assert.equal(dragLine().getAttribute('d'), pathBefore, 'reset edge routes did not restore the path')
console.log('edge route drag interaction: OK')

// ---------------------------------------------------------------------------
// Undo restores only the most recently dragged edge
// ---------------------------------------------------------------------------
const edgeGroups = () => qa('.vfsm-edge')
const edgeLineAt = (index) => {
  const group = edgeGroups()[index]
  return group === undefined ? null : group.querySelector('.vfsm-edge-line')
}
const pathsBeforeUndo = [edgeLineAt(0).getAttribute('d'), edgeLineAt(1).getAttribute('d')]
hit = edgeGroups()[0]
pointer('pointerdown', q('.vfsm-canvas'), { x: 60, y: 60 })
pointer('pointermove', q('.vfsm-canvas'), { x: 120, y: 110 })
pointer('pointerup', q('.vfsm-canvas'), { x: 120, y: 110 })
const pathAfterFirst = edgeLineAt(0).getAttribute('d')
assert.notEqual(pathAfterFirst, pathsBeforeUndo[0])
hit = edgeGroups()[1]
pointer('pointerdown', q('.vfsm-canvas'), { x: 70, y: 70 })
pointer('pointermove', q('.vfsm-canvas'), { x: 30, y: 100 })
pointer('pointerup', q('.vfsm-canvas'), { x: 30, y: 100 })
assert.notEqual(edgeLineAt(1).getAttribute('d'), pathsBeforeUndo[1])
click(toolbarButton('undoRoute'))
assert.equal(edgeLineAt(1).getAttribute('d'), pathsBeforeUndo[1], 'undo did not restore the last edge')
assert.equal(edgeLineAt(0).getAttribute('d'), pathAfterFirst, 'undo restored an older edge as well')
click(toolbarButton('undoRoute'))
assert.equal(edgeLineAt(0).getAttribute('d'), pathsBeforeUndo[0], 'second undo did not restore the first edge')
assert.equal(toolbarButton('undoRoute').disabled, true, 'undo should be disabled after all edits are undone')
console.log('undo last edge interaction: OK')

// ---------------------------------------------------------------------------
// Dragging a state box moves it, and undo restores only the last moved box
// ---------------------------------------------------------------------------
const nodeGroup = (name) => q('[data-state="' + name + '"]')
const nodeRect = (name) => {
  const rect = nodeGroup(name).querySelector('.vfsm-node-rect')
  return {
    x: Number(rect.getAttribute('x')),
    y: Number(rect.getAttribute('y')),
    width: Number(rect.getAttribute('width')),
    height: Number(rect.getAttribute('height')),
  }
}
const idleRectBefore = nodeRect('IDLE')
hit = nodeGroup('IDLE')
pointer('pointerdown', q('.vfsm-canvas'), { x: 50, y: 50 })
pointer('pointermove', q('.vfsm-canvas'), { x: 110, y: 90 })
pointer('pointerup', q('.vfsm-canvas'), { x: 110, y: 90 })
assert.ok(nodeRect('IDLE').x !== idleRectBefore.x || nodeRect('IDLE').y !== idleRectBefore.y,
  'dragging a state box did not move it')
const startRectAfter = nodeRect('START')
hit = nodeGroup('START')
pointer('pointerdown', q('.vfsm-canvas'), { x: 50, y: 50 })
pointer('pointermove', q('.vfsm-canvas'), { x: 30, y: 100 })
pointer('pointerup', q('.vfsm-canvas'), { x: 30, y: 100 })
assert.ok(nodeRect('START').y !== startRectAfter.y, 'dragging the second box did not move it')
click(toolbarButton('undoNode'))
assert.equal(nodeRect('START').y, startRectAfter.y, 'undo did not restore the last box')
assert.ok(nodeRect('IDLE').x !== idleRectBefore.x, 'undo restored an older box as well')
click(toolbarButton('undoNode'))
assert.equal(nodeRect('IDLE').x, idleRectBefore.x, 'second undo did not restore the first box')
assert.equal(nodeRect('IDLE').y, idleRectBefore.y)
console.log('state box drag + undo: OK')

// ---------------------------------------------------------------------------
// Dragging an edge endpoint moves the connection point, which stays on the box
// ---------------------------------------------------------------------------
const pathStartPoint = (path) => {
  const match = /^M([-\d.]+),([-\d.]+)/.exec(path)
  return { x: Number(match[1]), y: Number(match[2]) }
}
const startEdgeGroup = findStartEdge()
const sourceNode = nodeRect('IDLE')
const edgePathBefore = startEdgeGroup.querySelector('.vfsm-edge-line').getAttribute('d')
const startBefore = pathStartPoint(edgePathBefore)
hit = startEdgeGroup
pointer('pointerdown', q('.vfsm-canvas'), { x: startBefore.x, y: startBefore.y })
pointer('pointermove', q('.vfsm-canvas'), { x: sourceNode.x + 8, y: sourceNode.y + sourceNode.height / 2 })
pointer('pointerup', q('.vfsm-canvas'), { x: sourceNode.x + 8, y: sourceNode.y + sourceNode.height / 2 })
const edgePathAfter = findStartEdge().querySelector('.vfsm-edge-line').getAttribute('d')
assert.notEqual(edgePathAfter, edgePathBefore, 'dragging an edge endpoint did not move the connection point')
const startAfter = pathStartPoint(edgePathAfter)
// Label placement can change the automatic origin shift while dragging, so
// compare the endpoint with the box position after the layout settles.
const sourceAfter = nodeRect('IDLE')
const left = sourceAfter.x
const right = sourceAfter.x + sourceAfter.width
const top = sourceAfter.y
const bottom = sourceAfter.y + sourceAfter.height
const onBoundary = Math.min(
  Math.abs(startAfter.x - left), Math.abs(startAfter.x - right),
  Math.abs(startAfter.y - top), Math.abs(startAfter.y - bottom),
)
assert.ok(onBoundary <= 6, 'connection point left the box boundary: ' + JSON.stringify(startAfter))
assert.ok(startAfter.x >= left - 6 && startAfter.x <= right + 6
  && startAfter.y >= top - 6 && startAfter.y <= bottom + 6,
'dragged connection point is outside the box')
console.log('connection point drag: OK')

// ---------------------------------------------------------------------------
// Dragging a label slides it along its edge; reset restores the auto position
// ---------------------------------------------------------------------------
click(toolbarButton('resetRoutes'))
const labelRectAttrs = () => {
  const rect = findStartEdge().querySelector('.vfsm-label-rect')
  return {
    x: Number(rect.getAttribute('x')),
    y: Number(rect.getAttribute('y')),
    width: Number(rect.getAttribute('width')),
    height: Number(rect.getAttribute('height')),
  }
}
const labelBefore = labelRectAttrs()
hit = findStartEdge().querySelector('.vfsm-label-rect')
const labelCenter = { x: labelBefore.x + labelBefore.width / 2, y: labelBefore.y + labelBefore.height / 2 }
pointer('pointerdown', q('.vfsm-canvas'), labelCenter)
pointer('pointermove', q('.vfsm-canvas'), { x: labelCenter.x + 24, y: labelCenter.y + 50 })
pointer('pointerup', q('.vfsm-canvas'), { x: labelCenter.x + 24, y: labelCenter.y + 50 })
const labelAfter = labelRectAttrs()
assert.ok(Math.abs(labelAfter.y - labelBefore.y) > 1 || Math.abs(labelAfter.x - labelBefore.x) > 1,
  'dragging a label did not move it along the edge')
assert.ok(findStartEdge().textContent.includes('start'), 'label drag must not toggle the label style')
assert.equal(toolbarButton('resetRoutes').disabled, false, 'label edits should enable reset')
click(toolbarButton('resetRoutes'))
const labelReset = labelRectAttrs()
assert.ok(Math.abs(labelReset.x - labelBefore.x) < 0.6 && Math.abs(labelReset.y - labelBefore.y) < 0.6,
  'reset did not restore the automatic label position')
console.log('label position drag: OK')

// ---------------------------------------------------------------------------
// Clicking an edge opens the style panel; colour / dash / width apply
// ---------------------------------------------------------------------------
hit = findStartEdge()
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
assert.ok(q('.vfsm-edge-style') !== null, 'clicking an edge did not open the style panel')
const firstSwatch = q('.vfsm-edge-style .vfsm-swatch')
const customColor = firstSwatch.getAttribute('title')
click(firstSwatch)
const styledLineStyle = () => findStartEdge().querySelector('.vfsm-edge-line').getAttribute('style')
assert.ok(styledLineStyle().includes('stroke:' + customColor), 'swatch colour was not applied: ' + styledLineStyle())
const styledLabelFill = findStartEdge().querySelector('.vfsm-label-text').getAttribute('style')
assert.ok(styledLabelFill.includes('fill:' + customColor), 'edge label did not follow the custom colour')
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeDashed'))
assert.ok(styledLineStyle().includes('stroke-dasharray:7 5'), 'dashed style missing: ' + styledLineStyle())
click(byText('.vfsm-edge-style .vfsm-seg-btn', '2'))
assert.ok(styledLineStyle().includes('stroke-width:2'), 'line width missing: ' + styledLineStyle())
// Edge shapes: curve / straight / rounded, demonstrated on the self-loop.
const selfLoopEdge = () => qa('.vfsm-edge').find((edge) => {
  const title = edge.querySelector('title')
  return title !== null && title.textContent.startsWith('START → START')
})
hit = selfLoopEdge()
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
const selfPath = () => selfLoopEdge().querySelector('.vfsm-edge-line').getAttribute('d')
const curvePath = selfPath()
assert.ok(curvePath.includes(' Q'), 'default self-loop should be a curve: ' + curvePath)
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeStraight'))
assert.ok(!selfPath().includes('Q') && selfPath().includes('L'), 'straight shape not applied: ' + selfPath())
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeRounded'))
assert.ok(selfPath().includes('Q') && selfPath().includes('L'), 'rounded shape not applied: ' + selfPath())
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeCurve'))
assert.ok(selfPath().includes(' Q') && !selfPath().includes('L'), 'curve shape not applied: ' + selfPath())
assert.equal(selfPath(), curvePath)
click(byText('.vfsm-edge-style .vfsm-btn', 'edgeStyleClear'))
console.log('edge style panel: OK')

// ---------------------------------------------------------------------------
// Save produces a project file; opening it restores the custom edge style
// ---------------------------------------------------------------------------
const blobText = (blob) => new Promise((resolve, reject) => {
  const reader = new win.FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = () => reject(reader.error)
  reader.readAsText(blob)
})
let savedBlob = null
let capturedDownload = ''
const originalCreate = win.URL.createObjectURL
const originalRevoke = win.URL.revokeObjectURL
const originalAnchorClick = win.HTMLAnchorElement.prototype.click
win.URL.createObjectURL = (blob) => { savedBlob = blob; return 'blob:mock' }
win.URL.revokeObjectURL = () => {}
win.HTMLAnchorElement.prototype.click = function captureDownload() { capturedDownload = this.download }
try {
  click(byText('.vfsm-actions .vfsm-btn', 'saveProject'))
  assert.ok(savedBlob !== null, 'save did not produce a file')
  assert.ok(capturedDownload.endsWith('.vfsm.json'), 'project file must be a separate .vfsm.json: ' + capturedDownload)
  const projectText = await blobText(savedBlob)
  assert.ok(projectText.trim().startsWith('{'), 'project file must be plain JSON, not Verilog with comments')
  assert.ok(!projectText.includes('@vfsm-project-begin'), 'project file must not embed metadata into Verilog')
  const projectJson = JSON.parse(projectText)
  assert.ok(/module\s+\w+/.test(projectJson.code), 'saved project must carry the Verilog source')
  assert.equal(projectJson.edgeStyles[Object.keys(projectJson.edgeStyles)[0]].dash, 'dashed')
  const loaded = internals.parseProjectFile(projectText)
  assert.equal(loaded.kind, 'project')
  const fileInput = q('.vfsm-actions input[type="file"]')
  await act(async () => {
    TestUtils.Simulate.change(fileInput, { target: { files: [{ name: 'saved.vfsm.json', text: async () => projectText }] } })
    await new Promise(resolve => win.setTimeout(resolve, 30))
  })
  assert.ok(findStartEdge() !== undefined, 'reopened project lost the diagram')
  assert.ok(styledLineStyle().includes('stroke-dasharray:7 5'),
    'reopened project did not restore the custom style: ' + styledLineStyle())
  // Saving the reopened project again keeps a sane project file name.
  click(byText('.vfsm-actions .vfsm-btn', 'saveProject'))
  assert.ok(capturedDownload.endsWith('.vfsm.json') && !capturedDownload.includes('.vfsm.vfsm.json'),
    'project file name got duplicated: ' + capturedDownload)
  // Exporting Verilog stays clean: pure source, no diagram metadata.
  savedBlob = null
  click(byText('.vfsm-actions .vfsm-btn', 'exportVerilog'))
  assert.ok(savedBlob !== null, 'export did not produce a file')
  assert.ok(/\.(v|sv)$/.test(capturedDownload), 'exported design file must be .v/.sv: ' + capturedDownload)
  const exportedText = await blobText(savedBlob)
  assert.ok(!exportedText.includes('@vfsm-project-begin') && !exportedText.includes('"format"'),
    'exported Verilog must not contain project metadata')
  assert.equal(exportedText.trim(), loaded.code.trim())
  console.log('project save/open + separate Verilog export: OK')
} finally {
  win.URL.createObjectURL = originalCreate
  win.URL.revokeObjectURL = originalRevoke
  win.HTMLAnchorElement.prototype.click = originalAnchorClick
}

// ---------------------------------------------------------------------------
// Code and table stay in sync; diagram customizations survive mode switches
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), SAMPLE)
const idStartEdge = () => qa('.vfsm-edge').find((edge) => {
  const title = edge.querySelector('title')
  return title !== null && title.textContent.startsWith('IDLE → START')
})
const idStartStyle = () => idStartEdge().querySelector('.vfsm-edge-line').getAttribute('style')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'), 'custom style missing before mode switch')
click(byText('.vfsm-seg-btn', 'modeTable'))
const syncedRows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.equal(syncedRows.length, 5, 'table did not follow the imported Verilog')
const syncedInputs = syncedRows[0].querySelectorAll('input')
assert.equal(syncedInputs[0].value, 'IDLE')
assert.equal(syncedInputs[1].value, 'start')
assert.equal(syncedInputs[2].value, 'START')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'),
  'diagram customization disappeared after switching to the table')
setInput(syncedInputs[1], 'begin')
click(byText('.vfsm-seg-btn', 'modeCode'))
assert.ok(q('.vfsm-code').value.includes('if (begin)'), 'table edit did not reach the Verilog code')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'),
  'diagram customization disappeared after a table edit')
setTextarea(q('.vfsm-code'), q('.vfsm-code').value.replace('if (begin)', 'if (launch)'))
click(byText('.vfsm-seg-btn', 'modeTable'))
const codeEditedRows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.equal(codeEditedRows[0].querySelectorAll('input')[1].value, 'launch',
  'code edit did not reach the table')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'),
  'diagram customization disappeared after editing the code')

// Multi-module file: viewing the table must not rewrite the design, and an
// edited table only replaces the module it came from.
const twoModules = `
module fsm_a (input clk, rst, go, output reg [1:0] s);
  localparam A0 = 2'd0, A1 = 2'd1;
  reg [1:0] sn;
  always @(posedge clk) if (rst) s <= A0; else s <= sn;
  always @(*) begin case (s) A0: sn = go ? A1 : A0; A1: sn = A0; endcase end
endmodule
module fsm_b (input clk, rst, go, output reg [1:0] t);
  localparam B0 = 2'd0, B1 = 2'd1;
  reg [1:0] tn;
  always @(posedge clk) if (rst) t <= B0; else t <= tn;
  always @(*) begin case (t) B0: tn = go ? B1 : B0; B1: tn = B0; endcase end
endmodule`
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), twoModules)
click(byText('.vfsm-seg-btn', 'modeTable'))
const multiRows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.ok(multiRows.length > 0, 'table missing for multi-module file')
click(byText('.vfsm-seg-btn', 'modeCode'))
assert.equal(q('.vfsm-code').value.trim(), twoModules.trim(),
  'viewing the table without edits must not rewrite the design file')
click(byText('.vfsm-seg-btn', 'modeTable'))
const multiInputs = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))[0].querySelectorAll('input')
setInput(multiInputs[2], 'DONE_TARGET')
click(byText('.vfsm-seg-btn', 'modeCode'))
const mergedCode = q('.vfsm-code').value
assert.ok(mergedCode.includes('module fsm_a') && mergedCode.includes('module fsm_b'),
  'editing the table dropped another module from the file')
assert.ok(mergedCode.includes('DONE_TARGET'), 'table edit missing from the merged design')
console.log('code/table sync: OK')

// ---------------------------------------------------------------------------
// Holding Shift locks a dragged box or edge to the dominant X/Y axis
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), SAMPLE)
click(toolbarButton('resetRoutes'))
hit = nodeGroup('IDLE')
pointer('pointerdown', q('.vfsm-canvas'), { x: 40, y: 40 })
pointer('pointermove', q('.vfsm-canvas'), { x: 100, y: 60 }, { shiftKey: true })
pointer('pointerup', q('.vfsm-canvas'), { x: 100, y: 60 })
const shiftNodeEntry = Object.entries(internals.sessionState.nodeOffsets)
  .find(([key]) => key.endsWith('\u0000IDLE'))
assert.ok(shiftNodeEntry !== undefined, 'shift node drag was not recorded')
assert.ok(shiftNodeEntry[1].y === 0 && shiftNodeEntry[1].x > 0,
  'shift node drag should lock to X: ' + JSON.stringify(shiftNodeEntry[1]))
click(toolbarButton('undoNode'))
hit = findStartEdge()
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointermove', q('.vfsm-canvas'), { x: 90, y: 30 }, { shiftKey: true })
pointer('pointerup', q('.vfsm-canvas'), { x: 90, y: 30 })
const shiftEdgeEntry = Object.entries(internals.sessionState.routeOffsets)
  .find(([key]) => key.endsWith('IDLE\u0000START'))
assert.ok(shiftEdgeEntry !== undefined, 'shift edge drag was not recorded')
assert.ok(shiftEdgeEntry[1].y === 0 && shiftEdgeEntry[1].x > 0,
  'shift edge drag should lock to X: ' + JSON.stringify(shiftEdgeEntry[1]))
click(toolbarButton('undoRoute'))
console.log('shift axis lock: OK')

// ---------------------------------------------------------------------------
// Fullscreen toggle keeps the diagram usable and Escape exits the overlay
// ---------------------------------------------------------------------------
click(toolbarButton('fullscreen'))
let viewPane = q('.vfsm-view')
assert.ok(viewPane.classList.contains('is-fullscreen'), 'fullscreen fallback did not activate')
assert.equal(win.document.body.style.overflow, 'hidden')
act(() => {
  win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
})
viewPane = q('.vfsm-view')
assert.ok(!viewPane.classList.contains('is-fullscreen'), 'Escape did not leave fullscreen')
assert.equal(win.document.body.style.overflow, '')
console.log('fullscreen interaction: OK')

// ---------------------------------------------------------------------------
// Opening in an independent window moves the panel there; closing brings it back
// ---------------------------------------------------------------------------
const popupDom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/popup' })
const popupDocument = popupDom.window.document
const popupHandlers = {}
const popup = {
  document: popupDocument,
  closed: false,
  focus() {},
  addEventListener(type, handler) { popupHandlers[type] = handler },
  close() { this.closed = true },
}
const originalWindowOpen = win.open
win.open = () => popup
try {
  click(toolbarButton('openInWindow'))
  assert.ok(q('.vfsm-standalone-away') !== null, 'main panel did not show the standalone placeholder')
  assert.ok(popupDocument.querySelector('.vfsm-header') !== null, 'standalone window did not render the panel')
  assert.ok(popupDocument.querySelector('.vfsm-canvas-inner svg') !== null, 'standalone window has no diagram')
  act(() => { if (typeof popupHandlers.beforeunload === 'function') popupHandlers.beforeunload() })
  assert.equal(q('.vfsm-standalone-away'), null, 'main panel did not return after closing the window')
  assert.ok(q('.vfsm-header') !== null, 'main panel content missing after returning')
  console.log('standalone window portal: OK')
} finally {
  win.open = originalWindowOpen
}

// ---------------------------------------------------------------------------
// Generated Verilog round trip from the imported table
// ---------------------------------------------------------------------------
const tableModel = internals.createDefaultTable()
const generated = internals.generateVerilogFromTable(tableModel)
assert.ok(generated.code.includes('input  wire start'))
console.log('ALL DOM FEATURE TESTS PASSED')

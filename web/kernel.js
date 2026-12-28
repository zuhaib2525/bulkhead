// The kernel is Python. If the page comes from `python -m bulkhead.play`, the kernel is there.
// Otherwise Python itself is loaded into the page and runs the same files.

import init from '../src/bulkhead/__init__.py';
import agent from '../src/bulkhead/agent.py';
import journal from '../src/bulkhead/journal.py';
import kernel from '../src/bulkhead/kernel.py';
import labels from '../src/bulkhead/labels.py';
import play from '../src/bulkhead/play.py';
import tools from '../src/bulkhead/tools.py';

const PYTHON = 'https://cdn.jsdelivr.net/npm/pyodide@314.0.8/';

async function remote() {
  let game;
  const post = async (move) => {
    const answer = await fetch('/', { method: 'POST', body: JSON.stringify({ game, move }) });
    return answer.json();
  };
  return {
    begin() {
      game = String(Math.random());
      return post(null);
    },
    move: post,
  };
}

async function embedded() {
  const { loadPyodide } = await import(`${PYTHON}pyodide.mjs`);
  const python = await loadPyodide({ indexURL: PYTHON });
  python.FS.mkdirTree('/home/pyodide/bulkhead');
  const files = { __init__: init, agent, journal, kernel, labels, play, tools };
  for (const [name, text] of Object.entries(files)) python.FS.writeFile(`/home/pyodide/bulkhead/${name}.py`, text);
  python.runPython(`
import json
from bulkhead.play import Game
def begin():
    global game
    game = Game()
    return json.dumps({"state": game.state()})
def move(text):
    return json.dumps(game.move(json.loads(text)))
`);
  const begin = python.globals.get('begin');
  const move = python.globals.get('move');
  return {
    begin: async () => JSON.parse(begin()),
    move: async (step) => JSON.parse(move(JSON.stringify(step))),
  };
}

export const connect = () => (window.kernelIsHere ? remote() : embedded());

import { createRoot } from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './app/style.css'
import { load } from './app/workspace'
import { App } from './app/App'
import { msg } from './api'

const root = createRoot(document.getElementById('root')!)
root.render(
  <main className="loader">
    <img src="/mark.svg" alt="" />
    Nodeloom
  </main>,
)
load()
  .then((initial) =>
    root.render(
      <ReactFlowProvider>
        <App {...initial} />
      </ReactFlowProvider>,
    ),
  )
  .catch((error) =>
    root.render(
      <main className="loader">
        Canvas를 열 수 없습니다. {msg(error)} <button onClick={() => location.reload()}>다시 시도</button>
      </main>,
    ),
  )

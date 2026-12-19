import { createRoot } from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './app/style.css'
import { load } from './app/workspace'
import { App } from './app/App'
import { t, language } from '../shared/i18n'
import { msg } from './api'

document.documentElement.lang = language()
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
        {t('Canvas를 열 수 없습니다.', 'Could not open the canvas.')} {msg(error)}{' '}
        <button onClick={() => location.reload()}>{t('다시 시도', 'Retry')}</button>
      </main>,
    ),
  )

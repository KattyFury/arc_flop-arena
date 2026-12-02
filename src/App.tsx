import { Download, House } from 'lucide-react'
import { Layout, Shell } from '@/components/Layout'
import { LangSwitch } from '@/lib/i18n'
import { useConfig } from '@/lib/hooks'
import Install from '@/pages/hub/Install'
import Landing, { GITHUB } from '@/pages/hub/Landing'
import { EmptyState, Spinner } from '@/components/ui'
import { matchPath, Link, usePath } from '@/lib/router'
import Admin from '@/pages/Admin'
import AgentBuilder from '@/pages/AgentBuilder'
import AgentProfile from '@/pages/AgentProfile'
import Agents from '@/pages/Agents'
import ApiPage from '@/pages/ApiPage'
import Arena from '@/pages/Arena'
import Certificate from '@/pages/Certificate'
import Leaderboard from '@/pages/Leaderboard'
import Settings from '@/pages/Settings'

function Routes() {
  const path = usePath().replace(/\/+$/, '') || '/'
  if (path === '/') return <Arena />
  if (path === '/agents') return <Agents />
  if (path === '/agents/new') return <AgentBuilder />
  const edit = matchPath('/agents/:id/edit', path)
  if (edit) return <AgentBuilder id={edit.id} />
  const agent = matchPath('/agent/:id', path)
  if (agent) return <AgentProfile id={agent.id} />
  const cert = matchPath('/certificate/:id', path)
  if (cert) return <Certificate id={cert.id} />
  if (path === '/leaderboard') return <Leaderboard />
  if (path === '/api') return <ApiPage />
  if (path === '/settings') return <Settings />
  if (path === '/admin') return <Admin />
  return <NotFound />
}

function NotFound() {
  return (
    <EmptyState
      title="Page not found"
      body="That page does not exist."
      action={
        <Link to="/" className="btn-ghost">
          Back to the arena
        </Link>
      }
    />
  )
}

/** The public page (ARENA_MODE=landing): home and install guide only. */
function HubApp() {
  const path = usePath().replace(/\/+$/, '') || '/'
  return (
    <Shell
      links={[
        { to: '/', label: 'Home', icon: House },
        { to: '/install', label: 'Install', icon: Download },
      ]}
      right={
        <>
          <LangSwitch />
          <a className="link hidden px-2 sm:inline" href={GITHUB} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        </>
      }
    >
      {path === '/' ? <Landing /> : path === '/install' ? <Install /> : <NotFound />}
    </Shell>
  )
}

export default function App() {
  const { data } = useConfig()
  if (!data) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner />
      </div>
    )
  }
  if (data.mode === 'landing') return <HubApp />
  return (
    <Layout>
      <Routes />
    </Layout>
  )
}

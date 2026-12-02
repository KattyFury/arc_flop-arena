import { Layout } from '@/components/Layout'
import { EmptyState, Spinner } from '@/components/ui'
import { useConfig } from '@/lib/hooks'
import { matchPath, Link, usePath } from '@/lib/router'
import Admin from '@/pages/Admin'
import AgentBuilder from '@/pages/AgentBuilder'
import AgentProfile from '@/pages/AgentProfile'
import Agents from '@/pages/Agents'
import ApiPage from '@/pages/ApiPage'
import Arena from '@/pages/Arena'
import Certificate from '@/pages/Certificate'
import HubAgents from '@/pages/hub/HubAgents'
import HubHome from '@/pages/hub/HubHome'
import Install from '@/pages/hub/Install'
import Leaderboard from '@/pages/Leaderboard'
import Settings from '@/pages/Settings'

/** hub = the platform (arena.0xhieu.xyz); otherwise a player's own install. */
function Routes({ hub }: { hub: boolean }) {
  const path = usePath().replace(/\/+$/, '') || '/'
  if (path === '/') return hub ? <HubHome /> : <Arena />
  if (path === '/agents') return hub ? <HubAgents /> : <Agents />
  if (path === '/install' && hub) return <Install />
  if (!hub && path === '/agents/new') return <AgentBuilder />
  const edit = matchPath('/agents/:id/edit', path)
  if (edit && !hub) return <AgentBuilder id={edit.id} />
  const agent = matchPath('/agent/:id', path)
  if (agent) return <AgentProfile id={agent.id} />
  const cert = matchPath('/certificate/:id', path)
  if (cert) return <Certificate id={cert.id} />
  if (path === '/leaderboard') return <Leaderboard />
  if (path === '/api') return <ApiPage />
  if (path === '/settings' && !hub) return <Settings />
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

export default function App() {
  const { data } = useConfig()
  if (!data) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner />
      </div>
    )
  }
  return (
    <Layout>
      <Routes hub={data.mode === 'landing'} />
    </Layout>
  )
}

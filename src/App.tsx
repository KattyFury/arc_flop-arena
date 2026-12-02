import { Layout } from '@/components/Layout'
import { EmptyState } from '@/components/ui'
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
  return (
    <Layout>
      <Routes />
    </Layout>
  )
}

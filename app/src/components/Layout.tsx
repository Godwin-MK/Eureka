import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { listBranches } from '../api/branches'
import { useAuth } from '../auth'
import BranchSwitcher from './BranchSwitcher'
import { Button } from './UI'

type NavItem = { to: string; label: string }
type NavGroup = { title: string; items: NavItem[]; ownerOnly?: boolean }

const groups: NavGroup[] = [
  {
    title: 'Catalog',
    items: [
      { to: '/drugs', label: 'Drugs' },
      { to: '/products', label: 'Products' },
    ],
  },
  {
    title: 'Setup',
    ownerOnly: true,
    items: [{ to: '/setup/branches', label: 'Branches' }],
  },
]

function SetupBanner() {
  const { user } = useAuth()
  const location = useLocation()
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (user?.role !== 'admin') {
      setPending(false)
      return
    }
    let active = true
    listBranches()
      .then((result) => {
        if (active) setPending(result.setup_pending)
      })
      .catch(() => {
        if (active) setPending(false)
      })
    return () => { active = false }
  }, [user, location.pathname])

  if (!pending || location.pathname === '/setup/branches') return null

  return (
    <div className="notice-banner" role="status">
      A branch is still a draft. <NavLink to="/setup/branches">Finish setting it up</NavLink>
    </div>
  )
}

export default function Layout() {
  const { user, logout } = useAuth()
  const visibleGroups = groups.filter((group) => !group.ownerOnly || user?.role === 'admin')

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">✚</span>
          <div>
            <strong>Eureka</strong>
            <small>Pharmacy management</small>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {visibleGroups.map((group) => (
            <div className="nav-group" key={group.title}>
              <p className="nav-title">{group.title}</p>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-branch">
            <BranchSwitcher />
          </div>
          <div className="topbar-user">
            <span>{user?.username}</span>
            {user && <span className="role-chip">{user.role.replaceAll('_', ' ')}</span>}
            <Button variant="ghost" disabled={!user} onClick={() => { void logout() }}>
              Sign out
            </Button>
          </div>
        </header>
        <main className="content">
          <SetupBanner />
          <Outlet />
        </main>
      </div>
    </div>
  )
}
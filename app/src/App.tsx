import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth'
import ErrorBoundary from './components/ErrorBoundary'
import Layout from './components/Layout'
import { Loading } from './components/UI'

const Login = lazy(() => import('./pages/Login'))
const Drugs = lazy(() => import('./pages/Drugs'))
const Products = lazy(() => import('./pages/Products'))
const BranchSetup = lazy(() => import('./pages/BranchSetup'))

function PageLoading() {
  return <div className="page"><Loading /></div>
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth()
  if (status === 'loading') return <PageLoading />
  if (status !== 'authenticated') return <Navigate to="/login" replace />
  return <>{children}</>
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ErrorBoundary>
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/" element={<RequireAuth><Layout /></RequireAuth>}>
                <Route index element={<Navigate to="/drugs" replace />} />
                <Route path="drugs" element={<Drugs />} />
                <Route path="products" element={<Products />} />
                <Route path="setup/branches" element={<BranchSetup />} />
                <Route path="*" element={<Navigate to="/drugs" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </AuthProvider>
    </BrowserRouter>
  )
}
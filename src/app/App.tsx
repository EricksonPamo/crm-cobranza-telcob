import { RouterProvider } from 'react-router';
import { AuthProvider } from './contexts/AuthContext';
import { DatabaseProvider } from './context/DatabaseContext';
import { Toaster } from './components/ui/sonner';
import { router } from './routes';

export default function App() {
  return (
    <DatabaseProvider>
      <AuthProvider>
        <RouterProvider router={router} />
        <Toaster />
      </AuthProvider>
    </DatabaseProvider>
  );
}

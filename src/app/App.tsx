import { RouterProvider } from 'react-router';
import { AuthProvider } from './contexts/AuthContext';
import { DatabaseProvider } from './context/DatabaseContext';
import { Toaster } from './components/ui/sonner';
import { DialogoMensajes } from './components/ui/DialogoMensajes';
import { router } from './routes';

export default function App() {
  return (
    <DatabaseProvider>
      <AuthProvider>
        <RouterProvider router={router} />
        <Toaster />
        <DialogoMensajes />
      </AuthProvider>
    </DatabaseProvider>
  );
}

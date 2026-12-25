import '../styles/globals.css';
import { Header } from '../components/header';
import { FloatingCharacter } from "../components/ad";

export const metadata = {
  title: {
    template: '%s | Netlify',
    default: 'Netlify Starter',
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="min-h-screen">
      <body className="ntialiased text-white">
        <div className="flex flex-col min-h-screen bg-transparent">
          <div className="flex flex-col h-screen">
            <div className="flex flex-col w-full mx-auto grow">
              <Header />
              <main className="grow">{children}</main>
            </div>
          </div>
        </div>
        <FloatingCharacter />
      </body>
    </html>
  );
}

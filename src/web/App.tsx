import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { Toaster } from "sonner";
import { Layout } from "./components/Layout";
import { ReloginBanner } from "./components/ReloginBanner";
import { Lesson } from "./pages/Lesson";
import { NotFound, Placeholder } from "./pages/Placeholder";
import { Review } from "./pages/Review";
import { Today } from "./pages/Today";

const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <Today /> },
      { path: "topic/:id", element: <Lesson /> },
      { path: "review", element: <Review /> },
      { path: "test", element: <Placeholder title="Test hằng ngày" /> },
      { path: "progress", element: <Placeholder title="Tiến độ" /> },
      { path: "settings", element: <Placeholder title="Cài đặt" /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

export function App() {
  return (
    <>
      <RouterProvider router={router} />
      <ReloginBanner />
      <Toaster
        theme="system"
        position="top-center"
        richColors
        closeButton
        offset={{ top: "calc(env(safe-area-inset-top) + 12px)" }}
        mobileOffset={{ top: "calc(env(safe-area-inset-top) + 12px)" }}
      />
    </>
  );
}

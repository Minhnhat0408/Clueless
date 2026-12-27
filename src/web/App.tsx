import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { Toaster } from "sonner";
import { Layout } from "./components/Layout";
import { ReloginBanner } from "./components/ReloginBanner";
import { Course } from "./pages/Course";
import { CourseDrafts } from "./pages/CourseDrafts";
import { CourseShare } from "./pages/CourseShare";
import { CoursePreview } from "./pages/CoursePreview";
import { Courses } from "./pages/Courses";
import { Explore } from "./pages/Explore";
import { Lesson } from "./pages/Lesson";
import { Library } from "./pages/Library";
import { LibraryTopic } from "./pages/LibraryTopic";
import { NotFound } from "./pages/Placeholder";
import { Progress } from "./pages/Progress";
import { Reports } from "./pages/Reports";
import { Review } from "./pages/Review";
import { Settings } from "./pages/Settings";
import { SettingsLimits } from "./pages/SettingsLimits";
import { SettingsAI, SettingsReminders, SettingsSky } from "./pages/SettingsMore";
import { SettingsStudy } from "./pages/SettingsStudy";
import { Test } from "./pages/Test";
import { Today } from "./pages/Today";

const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <Today /> },
      { path: "topic/:id", element: <Lesson /> },
      { path: "review", element: <Review /> },
      { path: "test", element: <Test /> },
      { path: "library", element: <Library /> },
      { path: "library/:id", element: <LibraryTopic /> },
      { path: "progress", element: <Progress /> },
      { path: "settings", element: <Settings /> },
      { path: "settings/study", element: <SettingsStudy /> },
      { path: "settings/limits", element: <SettingsLimits /> },
      { path: "settings/ai", element: <SettingsAI /> },
      { path: "settings/sky", element: <SettingsSky /> },
      { path: "settings/reminders", element: <SettingsReminders /> },
      { path: "courses", element: <Courses /> },
      { path: "courses/c/:courseId", element: <CourseDrafts /> },
      { path: "courses/c/:courseId/share", element: <CourseShare /> },
      { path: "courses/:lessonId", element: <CoursePreview /> },
      { path: "explore", element: <Explore /> },
      { path: "c/:slug", element: <Course /> },
      { path: "reports", element: <Reports /> },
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
        toastOptions={{ className: "cl-toast" }}
        offset={{ top: "calc(env(safe-area-inset-top) + 12px)" }}
        mobileOffset={{ top: "calc(env(safe-area-inset-top) + 12px)" }}
      />
    </>
  );
}

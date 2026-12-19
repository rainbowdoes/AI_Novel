import "./globals.css";
export const metadata = {
  title: "栖页 · 私人小说书房",
  description: "读一章故事，导演下一章。",
  icons: {icon:"/favicon.svg"}
};
export default function RootLayout({ children }: {children:React.ReactNode}) {
  return <html lang="zh-CN"><body>{children}</body></html>
}

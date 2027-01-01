import { cn } from "@/lib/utils"

/** بلوک پایه اسکلتون — ظاهر و حرکت آن در globals.css (کلاس vs-skeleton) است. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("vs-skeleton rounded-md", className)}
      {...props}
    />
  )
}

export { Skeleton }

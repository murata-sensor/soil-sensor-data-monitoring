export function UserManualLink({ className = "" }: { className?: string }) {
  return (
    <a
      href={`${import.meta.env.BASE_URL}docs/07_user_guide.pdf`}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex min-h-11 items-center text-sm text-sky-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 ${className}`}
    >
      利用者マニュアル (PDF)
    </a>
  );
}

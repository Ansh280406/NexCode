import { Link } from 'react-router-dom';

export default function Brand({ to = '/dashboard', compact = false, onClick }) {
  return (
    <Link className="brand" to={to} onClick={onClick} aria-label="NexCode dashboard">
      <img className="brand-mark" src="/nexcode-mark.svg" alt="" />
      {!compact && <span>NexCode</span>}
    </Link>
  );
}

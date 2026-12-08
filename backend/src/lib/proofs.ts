import type { ProofType } from "@prisma/client";

/**
 * Proof `type` and `skills` are derived server-side from the candidate-supplied
 * URL + description, so the API stays minimal ({ url, description }) while
 * scoring and proof-requirement matching keep working unchanged.
 */

// alias -> canonical skill name. Multi-word aliases are matched as substrings,
// single words as whole tokens (so "go" doesn't match "go to the store").
const SKILL_ALIASES: [string, string][] = [
  ["node.js", "Node.js"],
  ["nodejs", "Node.js"],
  ["node", "Node.js"],
  ["typescript", "TypeScript"],
  ["javascript", "JavaScript"],
  ["react.js", "React"],
  ["react", "React"],
  ["next.js", "Next.js"],
  ["nextjs", "Next.js"],
  ["vue.js", "Vue"],
  ["vue", "Vue"],
  ["angular", "Angular"],
  ["svelte", "Svelte"],
  ["postgresql", "PostgreSQL"],
  ["postgres", "PostgreSQL"],
  ["mysql", "MySQL"],
  ["sqlite", "SQLite"],
  ["mongodb", "MongoDB"],
  ["mongo", "MongoDB"],
  ["redis", "Redis"],
  ["kafka", "Kafka"],
  ["rabbitmq", "RabbitMQ"],
  ["graphql", "GraphQL"],
  ["prisma", "Prisma"],
  ["fastify", "Fastify"],
  ["express", "Express"],
  ["django", "Django"],
  ["fastapi", "FastAPI"],
  ["flask", "Flask"],
  ["python", "Python"],
  ["golang", "Go"],
  ["rust", "Rust"],
  ["java", "Java"],
  ["spring", "Spring"],
  ["kotlin", "Kotlin"],
  ["swift", "Swift"],
  ["flutter", "Flutter"],
  ["dart", "Dart"],
  ["docker", "Docker"],
  ["kubernetes", "Kubernetes"],
  ["k8s", "Kubernetes"],
  ["aws", "AWS"],
  ["gcp", "GCP"],
  ["azure", "Azure"],
  ["tailwind", "Tailwind CSS"],
  ["css", "CSS"],
  ["html", "HTML"],
  ["figma", "Figma"],
  ["ux research", "UX Research"],
  ["prototyping", "Prototyping"],
  ["machine learning", "Machine Learning"],
  ["pytorch", "PyTorch"],
  ["tensorflow", "TensorFlow"],
  ["pandas", "Pandas"],
  ["numpy", "NumPy"],
];

const PORTFOLIO_HOSTS = [
  "behance.net",
  "dribbble.com",
  "figma.com",
  "notion.site",
  "readymag.com",
  "webflow.io",
  "cargo.site",
  "adobe.com",
];

const CERT_HOSTS = ["coursera.org", "credly.com", "udemy.com", "edx.org", "certificates"];

export function deriveProofType(url: string): ProofType {
  let host = "";
  let path = "";
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    path = parsed.pathname.toLowerCase();
  } catch {
    return "PROJECT";
  }
  if (host.endsWith("github.com") || host.endsWith("gitlab.com") || host.endsWith("bitbucket.org")) {
    return "GITHUB_REPO";
  }
  if (PORTFOLIO_HOSTS.some((h) => host.endsWith(h)) || path.includes("portfolio")) return "PORTFOLIO";
  if (CERT_HOSTS.some((h) => host.includes(h)) || path.endsWith(".pdf")) return "CERT";
  return "PROJECT";
}

export function deriveProofSkills(url: string, description: string): string[] {
  let decodedUrl = url;
  try {
    decodedUrl = decodeURIComponent(url);
  } catch {
    // keep raw url
  }
  const haystack = `${description} ${decodedUrl}`.toLowerCase();
  const tokens = new Set(haystack.split(/[^a-z0-9+#.]+/).filter(Boolean));

  const found: string[] = [];
  for (const [alias, canonical] of SKILL_ALIASES) {
    if (found.includes(canonical)) continue;
    const hit = alias.includes(" ") || alias.includes(".") || alias.includes("+")
      ? haystack.includes(alias)
      : tokens.has(alias);
    if (hit) found.push(canonical);
  }
  return found.slice(0, 10);
}

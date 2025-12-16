import { generateGitHubAppJWT } from "../github/githubAppAuth.mjs";
import { getInstallationToken } from "../github/getInstallationToken.mjs";

(async () => {
  const jwt = generateGitHubAppJWT();
  console.log("JWT generated ✔");

  const token = await getInstallationToken(process.env.GITHUB_INSTALLATION_ID);
  console.log("Installation token ✔", token.slice(0, 10));
})();

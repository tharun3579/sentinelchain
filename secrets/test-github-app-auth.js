import { generateGitHubAppJWT } from "../github/githubAppAuth.js";
import { getInstallationToken } from "../github/getInstallationToken.js";

(async () => {
  const jwt = generateGitHubAppJWT();
  console.log("JWT generated ✔");

  const token = await getInstallationToken(process.env.GITHUB_INSTALLATION_ID);
  console.log("Installation token ✔", token.slice(0, 10));
})();

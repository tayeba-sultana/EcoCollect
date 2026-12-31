import "dotenv/config";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";

const { NODE_ENV, DNS_SERVERS } = process.env;
if ((!NODE_ENV || NODE_ENV === "development") && DNS_SERVERS?.trim()) {
  const servers = DNS_SERVERS.split(",").map((server) => server.trim());
  dns.setServers(servers);
  dnsPromises.setServers(servers);
}

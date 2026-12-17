# Databricks framing for Worlds 1–3

The fundamentals worlds (1 Launch Pad, 2 Low Orbit, 3 Moon Base) are now set mostly in a Databricks context. Each question still teaches the general concept (layers, ports, DNS, CIDR, routing, NAT, state, proxies, TLS, hybrid links), but the scenario is a workspace, a cluster or a Databricks network. Worlds 4–6 were already Databricks and are unchanged.

## What stayed the same
- **114 questions.** No ids were added or removed, so saved progress, Leitner bays (Repair Bay), journey maps and concept-figure mappings all still line up.
- **Answers.** Every answer index is unchanged, and so is every answer's meaning except two (a few choices were reworded into the Databricks scenario):
  - `l1-port-ssh` now asks for the *service* on port 22, so the choices are services and the answer is SSH.
  - `l3-er-peering` now asks which ExpressRoute peering carries traffic to a front-end private endpoint, so the answer is **Private peering** (it used to be Microsoft peering for PaaS public endpoints).
- **Difficulty, type and figure for each question.** The only figure change is that `l1-dns-cname` and `l3-split-horizon` now draw the AWS variant of the `cname-chain` figure.

## Pure basics kept generic (8)
Forcing Databricks into these would have been contrived:
- `l1-osi-router`, `l1-osi-order`, `l1-tcpip-layers`, `l1-udp-connectionless`
- `l2-rfc1918`
- `l3-l7-routing`, `l3-l7-which`, `l3-mtls`

## Coverage
"Databricks-framed" means the question names Databricks and cites Databricks docs. `tests/validate_questions.mjs` now enforces this and prints the count.

| World | Reframed | Databricks-framed (validator count) |
|---|---|---|
| 1 Launch Pad | 12 of 16 | 12/16 = 75% |
| 2 Low Orbit | 17 of 18 | 15/18 = 83% |
| 3 Moon Base | 15 of 18 | 14/18 = 78% |
| **1–3 total** | **44 of 52** | **41/52 = 79%** |

Three reframed questions are set in a workspace context but don't name Databricks, so the validator doesn't count them: `l2-peering-transitive`, `l2-overlap` (a workspace VPC) and `l3-tls-order` (a notebook client calling the workspace REST API).

## New validator rule
A question in a non-`dbx-*` topic whose prompt, explanation or correct answers mention "Databricks" must:
- cite a Databricks docs URL, and
- cite one for each cloud it names, using the same per-cloud check as the `dbx-*` topics.

## Facts used and where they come from
Each fact below was checked on 2026-12-17 against the page cited:
- AWS customer-managed VPC: subnets /17–/26, 2 subnets in different AZs, 2 IPs per node, NAT gateway in its own subnet, `0.0.0.0/0` route, DNS hostnames and resolution enabled, S3 gateway endpoint recommended. SG egress ports: 443, 3306, 53 (custom DNS), 6666 (PrivateLink only), 2443 (compliance security profile), 5432 (Lakebase), 8443/8445, 8444, and 8446–8451 reserved. NACL: allow all inbound from `0.0.0.0/0`, prioritized. — https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc
- AWS SCC: no public IPs, no open inbound ports, HTTPS 443 tunnel to the relay, on by default. — https://docs.databricks.com/aws/en/security/network/classic/secure-cluster-connectivity
- AWS back-end PrivateLink: `%sh nslookup <workspace-url>` should return the VPC endpoint's private IP. — https://docs.databricks.com/aws/en/security/network/classic/privatelink
- AWS front-end PrivateLink: `myworkspace.cloud.databricks.com` has canonical name `sydney.privatelink.cloud.databricks.com`, and without `privatelink` in the chain private access doesn't work. Also: transit VPC, TCP 443, and on-prem connects over Direct Connect or VPN. — https://docs.databricks.com/aws/en/security/network/front-end/front-end-private-connect
- Azure VNet injection: host and container subnets /26 or larger (as small as /28 allowed but not recommended), one IP per node in each subnet, NAT gateway on both subnets for stable egress IPs, 111/2049 if outbound is restricted, NSG outbound 3306 for the metastore, inbound 22/5557 only if SCC is disabled. — https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject
- Azure sizing. — https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/network-sizing
- Azure SCC: relay on 443, and a NAT gateway on both workspace subnets for a stable egress IP (Salesforce is the docs' own example). — https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/secure-cluster-connectivity
- Azure NAT Gateway gives a stable IP but doesn't filter; filtering is a UDR to Azure Firewall or an NVA. This is the previously verified supporting reference. — https://learn.microsoft.com/en-us/azure/nat-gateway/nat-gateway-resource
- Azure UDRs for VNet-injected workspaces. — https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/udr
- Azure inbound Private Link: `privatelink.azuredatabricks.net` zone, hub-spoke with a transit VNet, testing from a network connected by VPN or ExpressRoute, the `adb-….azuredatabricks.net` URL format, and conditional forwarding of `*.azuredatabricks.net` and `*.privatelink.azuredatabricks.net` to Azure DNS. — https://learn.microsoft.com/en-us/azure/databricks/security/network/front-end/front-end-private-connect
- Azure Private Link concepts: the UI loads static assets from public CDN domains even with inbound Private Link. — https://learn.microsoft.com/en-us/azure/databricks/security/network/concepts/privatelink-concepts
- GCP customer-managed VPC: subnet /29 to /9. — https://docs.databricks.com/gcp/en/security/network/classic/customer-managed-vpc
- Compute environment variables (used by the forward-proxy question). — https://docs.databricks.com/aws/en/compute/configure#environment-variables
- Init scripts (used by the TLS-inspection question). — https://docs.databricks.com/aws/en/init-scripts/

General networking facts are standard and have no Databricks URL: ephemeral ports, longest-prefix match, peering being non-transitive, private vs Microsoft peering, 168.63.129.16, GCP reserving 4 addresses, and AWS/Azure reserving 5.

## Fact-check fixes (second pass)
A cross-vendor fact-check of the first version led to these corrections:
- **`l2-default-route`, `l2-snat`, `l2-lpm`, `l2-nat-placement`, World 2 briefing.** These no longer imply that classic compute must egress through a NAT gateway. The NAT questions are now scoped to a standard internet-egress deployment, and the explanations note that SCC means no public IPs, no open inbound ports and an outbound tunnel. SCC doesn't require NAT. On AWS, a strict air-gap deployment (back-end PrivateLink plus S3 gateway, STS and Kinesis interface endpoints) has no NAT or internet gateway. — https://docs.databricks.com/aws/en/security/network/classic/privatelink#option-2-strict-air-gap-deployment
- **`l2-overlap`.** This now separates attachment from routing:
  - AWS rejects VPC peering between overlapping CIDRs.
  - A Transit Gateway accepts the second attachment but doesn't propagate the overlapping VPC's routes or route between them.
  - Sources: https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-basics.html and https://docs.aws.amazon.com/vpc/latest/tgw/tgw-vpc-attachments.html (concept text updated too).
- **`l3-transparent-proxy`.** The stem now says the browser still addresses the workspace URL directly and the interception is inline. The explanation says why that rules out a reverse proxy.
- **`l2-fit-20-in-16`.** The explanation states the assumption behind "up to 8 workspaces": two unique /20s per workspace and nothing else allocated in the VPC.

I re-scanned the rest of the bank (questions, concepts, journeys) for the same "NAT is mandatory" implication:
- The World 4–6 questions and the classic-cluster journey already present NAT/firewall **or** private endpoints as alternatives.
- `l2-stable-egress` and `l3-udr-internet` describe NAT only as the way to get a stable egress IP, not as a requirement.

## Changed questions: old stem → new stem
### World 1

| id | old stem | new stem | docs |
|---|---|---|---|
| `l1-handshake-order` | Order the TCP connection setup. | With secure cluster connectivity, each classic Databricks cluster node opens an outbound HTTPS connection (TCP 443) to the SCC relay. Order the TCP setup for that connection. | <https://docs.databricks.com/aws/en/security/network/classic/secure-cluster-connectivity> |
| `l1-udp-uses` | Select every use that typically runs over UDP. | Traffic leaving a Databricks cluster node includes the flows below. Select every one that typically runs over UDP. | <https://docs.databricks.com/aws/en/security/network/classic/secure-cluster-connectivity> |
| `l1-port-ssh` | Which well-known port does SSH use? | An Azure Databricks workspace with secure cluster connectivity DISABLED gets inbound NSG rules from the AzureDatabricks service tag on ports 22 and 5557. Which well-known service uses port 22? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject><br><https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/secure-cluster-connectivity> |
| `l1-port-postgres` | Enter the default PostgreSQL port. | On AWS, Databricks classic compute connecting to Lakebase needs a workspace security group egress rule on the PostgreSQL port. Enter that port. | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l1-port-db-pairs` | Which port-to-service pairings are correct? | A Databricks job reads several source databases over JDBC, and the firewall team asks which ports to open. Which port-to-service pairings are correct? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc><br><https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject> |
| `l1-port-misc` | An NFS mount needs one more port opened. Which one is the NFS port? | If you restrict outbound traffic from an Azure Databricks workspace VNet, Databricks recommends opening ports 111 and 2049 so certain library installs work. Which of those is the NFS port? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject> |
| `l1-dns-port` | DNS uses port 53 over… | Databricks clusters reach the control plane, the SCC relay and storage by DNS name, so a locked-down network must let DNS through. DNS uses port 53 over… | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l1-dns-a` | Which DNS record type maps a hostname to an IPv4 address? | To check Databricks back-end PrivateLink on AWS, you run "nslookup <workspace-url>" in a notebook and expect the workspace VPC endpoint's private IP. Which DNS record type maps a hostname to an IPv4 address like that? | <https://docs.databricks.com/aws/en/security/network/classic/privatelink> |
| `l1-dns-cname` | workspace.example.com resolves by pointing at another name, which then resolves to an IP. What record is that first hop? | With Databricks front-end PrivateLink on AWS, nslookup of myworkspace.cloud.databricks.com shows "canonical name = sydney.privatelink.cloud.databricks.com" before the IP. What record type is that first hop? | <https://docs.databricks.com/aws/en/security/network/front-end/front-end-private-connect> |
| `l1-dns-path` | Order an uncached DNS lookup for docs.example.com. | A laptop looks up a Databricks workspace URL such as myworkspace.cloud.databricks.com for the first time, with nothing cached. Order the lookup. | <https://docs.databricks.com/aws/en/security/network/front-end/front-end-private-connect> |
| `l1-dns-ttl` | You changed a DNS record, but some clients still get the old IP. What controls how long they cache it? | You moved Databricks users to AWS front-end PrivateLink, so the workspace URL now resolves through a privatelink name to a private endpoint IP. Some laptops still get the old public IP. What controls how long they keep the cached answer? | <https://docs.databricks.com/aws/en/security/network/front-end/front-end-private-connect> |
| `l1-diagram-ports` | One service on the launch pad is labeled with the WRONG default port. Click it. | One destination in this Databricks cluster egress plan is labeled with the WRONG default port. Click it. | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |

### World 2

| id | old stem | new stem | docs |
|---|---|---|---|
| `l2-total-24` | How many total addresses are in a /24 block? | An AWS Databricks workspace subnet is a /24. How many total addresses does it hold? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l2-aws-26` | How many usable IPs are in a /26 subnet on AWS (5 reserved per subnet)? | /26 is the smallest workspace subnet Databricks allows on AWS. How many usable IPs does it have (AWS reserves 5 per subnet)? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l2-azure-28` | How many usable IPs are in a /28 subnet on Azure (5 reserved)? | Azure Databricks lets you create host and container subnets as small as /28, though it recommends /26 or larger. How many usable IPs does a /28 have (Azure reserves 5)? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject> |
| `l2-aws-24` | How many usable IPs are in a /24 subnet on AWS? | Before you work out node capacity for a /24 Databricks workspace subnet on AWS, how many usable IPs does it have? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l2-gcp-28` | GCP reserves 4 addresses in a subnet's primary range. How many usable IPs are in a /28 there? | A Databricks subnet in a GCP customer-managed VPC can be anywhere from /29 to /9. GCP reserves 4 addresses in a subnet's primary range. How many usable IPs are in a /28? | <https://docs.databricks.com/gcp/en/security/network/classic/customer-managed-vpc> |
| `l2-fit-26-in-24` | How many /26 subnets fit inside a /24? | You carve a /24 into /26 subnets, the smallest workspace subnet size Databricks allows on AWS. How many /26s fit? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l2-fit-20-in-16` | You carve 10.0.0.0/16 into /20 subnets. How many do you get? | Several Databricks workspaces share one AWS VPC, 10.0.0.0/16, and each gets its own /20 subnets (Databricks recommends unique subnets per workspace). How many /20 subnets fit in the VPC? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l2-min-prefix-100` | What is the smallest Azure subnet that gives at least 100 usable IPs? Enter the prefix length (for example 25 for /25). | An Azure Databricks workspace must run 100 nodes at once, and each node takes one IP in the host subnet and one in the container subnet. What is the smallest subnet that works? Enter the prefix length (for example 25 for /25). | <https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject><br><https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/network-sizing> |
| `l2-lpm` | A route table has: 10.0.0.0/8 → Transit GW, 10.1.0.0/16 → peering, 0.0.0.0/0 → NAT. Where does a packet to 10.1.4.20 go? | The route table on an AWS Databricks workspace subnet has: 10.0.0.0/8 → Transit GW, 10.1.0.0/16 → peering, 0.0.0.0/0 → NAT. A cluster connects to a source database at 10.1.4.20. Which route does the packet take? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l2-default-route` | What is 0.0.0.0/0 in a route table? | In a standard internet-egress deployment of an AWS customer-managed VPC, the route table for the Databricks workspace subnets sends 0.0.0.0/0 to a NAT gateway. What is 0.0.0.0/0? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc><br><https://docs.databricks.com/aws/en/security/network/classic/privatelink#option-2-strict-air-gap-deployment> |
| `l2-peering-transitive` | VPC A peers with B, and B peers with C. Can A reach C through B? | A workspace VPC (A) peers with a shared-services VPC (B), and B peers with a data VPC (C). Can clusters in A reach a database in C through B? | — (no Databricks claim) |
| `l2-overlap` | Two VPCs both use 10.0.0.0/16. What blocks peering them or attaching both to a Transit Gateway? | A new workspace VPC was created with 10.0.0.0/16, the same CIDR as the VPC that holds the source databases. The peering request fails, and with both VPCs attached to one Transit Gateway the clusters still can't reach the databases. What is the root cause? | <https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-basics.html><br><https://docs.aws.amazon.com/vpc/latest/tgw/tgw-vpc-attachments.html> |
| `l2-snat` | What does SNAT on a NAT gateway do? | In a standard internet-egress deployment, classic Databricks cluster nodes (which have no public IPs under secure cluster connectivity) reach the internet through a NAT gateway. What does SNAT on that gateway do? | <https://docs.databricks.com/aws/en/security/network/classic/secure-cluster-connectivity><br><https://docs.databricks.com/aws/en/security/network/classic/privatelink#option-2-strict-air-gap-deployment> |
| `l2-nat-placement` | Private VMs can't reach the internet. One component is in the WRONG place. Click it. | Clusters in an AWS customer-managed VPC can't reach the internet. One component is in the WRONG place. Click it. | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc><br><https://docs.databricks.com/aws/en/security/network/classic/privatelink#option-2-strict-air-gap-deployment> |
| `l2-stable-egress` | A partner will only accept traffic from an allowlisted IP. What gives your private workloads a stable egress IP? | A SaaS partner such as Salesforce only accepts traffic from allowlisted IPs. What gives your classic Azure Databricks clusters a stable egress IP? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/secure-cluster-connectivity><br><https://learn.microsoft.com/en-us/azure/nat-gateway/nat-gateway-resource> |
| `l2-nacl-ephemeral` | Outbound HTTPS from a subnet worked until someone added a custom NACL that allows only outbound 443. Now responses never arrive. Why? | Databricks requires the AWS workspace subnets' NACL to allow all inbound traffic from 0.0.0.0/0. An engineer replaced that rule with one allowing only inbound TCP 443. Now clusters' outbound HTTPS calls get no responses. Why? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l2-stateful` | Which of these filters are stateful (return traffic allowed automatically)? | A Databricks deployment can filter traffic in several places. Which of these filters are stateful (return traffic allowed automatically)? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc><br><https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject><br><https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/udr> |

### World 3

| id | old stem | new stem | docs |
|---|---|---|---|
| `l3-forward-proxy` | Clients set HTTPS_PROXY and NO_PROXY to send outbound web traffic through a gateway. What kind of proxy is that? | A team sets the HTTPS_PROXY and NO_PROXY environment variables on their Databricks clusters so outbound web traffic from the nodes goes through the corporate proxy. What kind of proxy is that? | <https://docs.databricks.com/aws/en/compute/configure#environment-variables> |
| `l3-transparent-proxy` | No client config exists, yet all web traffic is intercepted by a proxy in the network path. What is it? | Users' browsers have no proxy settings and still address the Databricks workspace URL directly, yet a device inline in the corporate network path intercepts every request. What is it? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/concepts/privatelink-concepts> |
| `l3-tls-order` | Order this simplified TLS handshake. | A notebook client calls the workspace REST API at https://<workspace-url>. Order this simplified TLS handshake. | — (no Databricks claim) |
| `l3-zscaler` | Behind a Zscaler/Palo Alto TLS-inspecting proxy, cluster pip installs fail with SSL: CERTIFICATE_VERIFY_FAILED. Root cause? | Behind a Zscaler or Palo Alto TLS-inspecting proxy, pip installs on every Databricks cluster fail with SSL: CERTIFICATE_VERIFY_FAILED. Root cause? | <https://docs.databricks.com/aws/en/init-scripts/> |
| `l3-vpn` | Which hybrid link is IPsec over the public internet: cheaper, but with variable performance? | On-prem users will reach an AWS Databricks workspace through a front-end PrivateLink endpoint in a transit VPC. Which hybrid link option is IPsec over the public internet: cheaper, but with variable performance? | <https://docs.databricks.com/aws/en/security/network/front-end/front-end-private-connect> |
| `l3-bgp` | Which protocol exchanges routes between on-prem and cloud over Direct Connect, ExpressRoute, or VPN? | Your data center reaches the transit VPC that holds a Databricks workspace's front-end endpoint over AWS Direct Connect. Which protocol exchanges routes between on-prem and AWS on that link? | <https://docs.databricks.com/aws/en/security/network/front-end/front-end-private-connect> |
| `l3-er-peering` | Over ExpressRoute, which peering reaches Azure PaaS public endpoints (as opposed to your VNets)? | On-prem users reach an Azure Databricks workspace over ExpressRoute, through a front-end private endpoint in a transit VNet. Which ExpressRoute peering carries that traffic? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/front-end/front-end-private-connect> |
| `l3-hub-spoke` | On Azure, you need spokes and on-prem to reach each other through a central inspection point. Which design fits? | On Azure, several Databricks workspace VNets (spokes) and on-prem must reach each other through a central firewall. Which design fits? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/front-end/front-end-private-connect> |
| `l3-udr-internet` | An Azure subnet has a UDR 0.0.0.0/0 with next hop "Internet". The security team expects all egress to go through the firewall NVA. What actually happens? | An Azure Databricks workspace's host and container subnets have a UDR 0.0.0.0/0 with next hop "Internet". The security team expects all cluster egress to be filtered by Azure Firewall. What actually happens? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/udr><br><https://learn.microsoft.com/en-us/azure/nat-gateway/nat-gateway-resource> |
| `l3-pe-vs-se` | Which Azure option puts a NIC with a PRIVATE IP in your VNet, mapped to one specific PaaS resource? | Clusters in a VNet-injected Azure Databricks workspace must reach one ADLS storage account privately. Which option puts a NIC with a PRIVATE IP in your VNet, mapped to that one storage account? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/classic/vnet-inject> |
| `l3-gateway-endpoint` | Which are true about AWS gateway endpoints? | Databricks recommends a regional S3 gateway endpoint that the cluster subnets of an AWS customer-managed VPC can reach directly. Which are true about gateway endpoints? | <https://docs.databricks.com/aws/en/security/network/classic/customer-managed-vpc> |
| `l3-split-horizon` | Inside the VPC a name resolves to a private-endpoint IP, but from the internet the same name returns a public IP. What is this? | Inside the transit VPC, the Databricks workspace URL resolves to the front-end PrivateLink endpoint's private IP, but from the internet the same name returns a public IP. What is this? | <https://docs.databricks.com/aws/en/security/network/front-end/front-end-private-connect> |
| `l3-hybrid-forward` | On-prem clients must resolve names in an Azure Private DNS zone. Where should on-prem DNS servers conditionally forward? | On-prem users must resolve an Azure Databricks workspace URL through the privatelink.azuredatabricks.net Private DNS zone. Where should on-prem DNS servers conditionally forward? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/front-end/front-end-private-connect> |
| `l3-azure-dns-vip` | What is 168.63.129.16 in Azure? | An audit of traffic from Azure Databricks cluster nodes finds DNS queries to 168.63.129.16. What is that address? | <https://learn.microsoft.com/en-us/azure/databricks/security/network/front-end/front-end-private-connect> |
| `l3-diagram-dns` | On-prem users resolve the Private Link service to its PUBLIC IP. Click the misconfigured hop. | On-prem users resolve the Azure Databricks workspace URL (adb-….azuredatabricks.net) to its PUBLIC IP. Click the misconfigured hop. | <https://learn.microsoft.com/en-us/azure/databricks/security/network/front-end/front-end-private-connect> |


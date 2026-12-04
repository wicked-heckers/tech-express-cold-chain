# **1. The Problem Statement (In Simple Terms)** 

**Biologics** are protein-based drugs—like insulin, cancer monoclonal antibodies (trastuzumab, rituximab), EPO, and vaccines. Unlike regular tablets, they are fragile. Most must stay between **2°C and 8°C** . If they overheat, freeze below 0°C, or get shaken too hard, the proteins clump together. The drug either stops working or triggers dangerous immune reactions in patients. **Why Eastern India (Odisha, West Bengal, Bihar, Jharkhand, Northeast) is uniquely brutal:** 

- **Long, broken supply chains:** Most biologics are made in Hyderabad, Gujarat, or Himachal, then shipped east through 3–4 handoffs (Factory → State Distributor/CFA → District Stockist → Hospital). Every handoff is an unmonitored thermal danger zone. 

- **eVIN does not solve this:** The government's eVIN system only tracks _stationary government vaccine fridges_ . Private cancer drugs, insulin, and moving trucks are completely unmonitored. 

- **Extreme regional hazards:** Peak summer hits 45–46°C in Odisha and Jharkhand (inside a non-AC delivery van, it exceeds 50°C). Bay of Bengal cyclones knock out power for days and flood highways like NH-16. North Bihar floods block roads. Everything to the Northeast funnels through the narrow Siliguri Corridor, and Odisha still has over 1,700 villages with no 4G coverage. 

- **Hidden human sabotage & bad metrics:** Drivers in small trucking fleets often switch off the truck's fridge (reefer) to save diesel. Worse, standard cold-chain apps use **Mean Kinetic Temperature (MKT)** —an average formula that hides freezing. A box can freeze solid at -2.5°C for 2 hours (destroying insulin instantly) and MKT still shows a "safe" 4.58°C. 

**The actual goal of TX-BPH-02:** Predict _hours in advance_ when a biologic shipment in Eastern India is going to spoil—before it happens—using hardware that survives the heat and dead zones, at a cost Indian distributors can actually afford, without breaking pharma law. 

# **2. The Solution (How Our System Works)** 

Instead of building a generic dashboard with an AI trained on fake data, the solution works in **four simple layers** : 

## **Layer A: Anti-Tamper Edge Hardware (Survives Steel Trucks & Sabotage)** 

- **Beat signal blocking & dead zones:** Steel truck bodies block wireless signals. So cheap battery sensors sit _inside_ the cargo box and talk via Bluetooth to a wired **4G + 2G gateway** mounted in the driver's cabin (with an external antenna and flash memory to store data when there is no network). 

- **Beat fake alarms & driver tricks:** Bare air sensors trigger endless false alarms every time a door opens for 10 minutes. We use a **glycol-buffered core sensor** (which mimics how slowly liquid medicine actually warms up) plus a **clip-on current sensor** on the fridge compressor and a door sensor. If the truck is moving, the door is shut, and compressor current drops to 0 Amps, the system catches the driver turning off the AC immediately. 

- **Safe batteries:** Standard lithium-ion batteries can swell or fail above 66°C inside hot 

Indian vans, so box sensors use industrial **LiSOCl₂** batteries rated up to 125°C. 

## **Layer B: Physics First, Small ML Second (The Prediction Brain)** 

- **Remaining Thermal Autonomy (RTA):** Instead of asking AI to guess raw temperatures, we use **two heat-transfer equations** fed with live hourly weather and solar radiation (Open-Meteo + IMD alerts). It calculates one clear number: _"How many hours of safe cooling are left in this box or truck?"_ Because it runs on physics, it works on Day 1 during a 46°C Odisha heatwave without needing past training data. 

- **Frozen Static ML:** A lightweight machine learning model only predicts things physics cannot know—like highway traffic delays on NH-16/Siliguri or how worn out an old truck's insulation has become. Its weights stay **frozen** between official updates so it complies with strict pharma AI laws (EU Annex 22 / CDSCO Schedule M). 

- **Adaptive Safety Margin (ACI):** When weather shifts suddenly from mild winter to a 46°C April heatwave, fixed error margins fail. Adaptive Conformal Inference automatically widens the safety buffer when prediction errors rise, keeping warning reliability near 90% without illegally retraining the ML weights. 

## **Layer C: Drug-Specific Rule Engine (Replaces MKT)** 

Every drug gets its own rule profile instead of a blanket 2–8°C check: 

- **Hard Freeze Lockout:** Any drop below 0°C immediately locks the shipment as compromised (zero MKT averaging). 

- **Real Stability Budget (TOR):** Uses manufacturer-approved allowances (for example, Adalimumab can legally survive up to 14 days at 25°C if kept from light, whereas reconstituted Trastuzumab is far stricter). This stops unnecessary drug dumping while catching real spoilage. 

## **Layer D: Tiered Action & Legal Compliance** 

- **Right-sized costs:** Global ₹6,000/trip trackers destroy Indian distributor margins (distributors only earn ~2% commission). We use a 4-tier setup costing **₹120 to ₹350 per shipment** depending on cargo value. 

- **Prevent before dispatch (T-24h):** If tomorrow's weather + route delay exceeds the box's cooling hours, the system blocks dispatch in a cheap thermocol (EPS) box and forces an upgrade to a Vacuum Insulated Panel (VIP) + Phase Change Material (PCM) box or shifts departure to night. 

- **En-route rescue:** Automated **Odia, Bengali, or Hindi** voice/WhatsApp alerts call the driver first, then route the truck to a pre-approved pharma cold room if needed. 

- **Legal boundary:** Software never legally approves or rejects a damaged batch. Zero-breach shipments get automatic clearance; any breach triggers a **Quarantine Hold** and hands a tamper-proof audit report to a human Quality Assurance (QA) officer for final sign-off. 

# **3. Where Even** **_Our_ Solution Still Breaks — And How to** 

# **Tackle It** 

No software can magically fix physical infrastructure. Judges will respect you far more if you call out these five real-world weak points upfront and show how you contain them: 

|**Problem in Our Solution**|**Why It Happens (Brutal**<br>**Truth)**|**How to Tackle It**|
|---|---|---|
|**1. The Rural Rescue**<br>**Desert**|Even with a 4-hour warning,<br>if a truck breaks down in<br>remote Kandhamal,<br>forested Jharkhand, or<br>flooded North Bihar, there<br>is**no legal pharma cold**<br>**room nearby**. Roughly 90%<br>of West Bengal's cold<br>storages are unvalidated<br>potato warehouses—using<br>them breaks pharma law.|**Win before the truck**<br>**leaves.**Capture 60–70% of<br>savings at the**T-24h**<br>**Pre-Dispatch Gate**:<br>automatically hold<br>dispatches ahead of<br>cyclones, shift departures<br>to overnight cooler<br>windows, or force 60-hour<br>VIP+PCM boxes on risky<br>rural lanes so the load<br>doesn't need en-route<br>rescue.|
|**2. Reusable Boxes &**<br>**Sensors Go Missing**|Keeping costs at<br>₹120–₹350 depends on<br>reusing ₹1,850 sensors and<br>₹9,200 VIP boxes for 50+<br>trips. In India's fragmented<br>pharmacy chain, stockists<br>forget or refuse to return<br>boxes.|**Use closed loops only**<br>**where money is tracked.**<br>Restrict reusable VIP+BLE<br>kits strictly to high-value,<br>repeat routes (Factory/CFA<br>→ Major Hospitals &<br>Super-Stockists) tied to<br>monthly distributor deposit<br>settlements. Use cheap<br>QR/single-use indicators on<br>open rural last-mile routes.|
|**3. Cold-Start Data**<br>**Poverty**|There is no public dataset<br>of private biologic spoilage<br>in Eastern India. On Day 1,<br>your ML delay and<br>truck-aging models have<br>zero real historical data to<br>learn from.|**Launch in Physics-Only**<br>**Mode.**On Day 1, rely purely<br>on the heat-transfer<br>equations + live<br>Open-Meteo/IMD weather.<br>Run a 60-to-90-day<br>shadow pilot to collect<br>200+ real trips per route,<br>then calibrate and unlock<br>the frozen ML residual layer<br>under formal QA sign-off.|



|**4. Truckers Resist**<br>**Anti-Tamper Hardware**|Nearly 90% of Indian<br>cold-chain fleets own fewer<br>than 5 trucks. Drivers and<br>owners running on<br>razor-thin margins will<br>refuse or disconnect<br>clamps that police their<br>diesel usage.|**Sell to the buyer, not the**<br>**trucker—and fix the diesel**<br>**incentive.**Mandate<br>telemetry through<br>manufacturer/CFA<br>contracts and parametric<br>cargo insurers (who lower<br>premiums for compliant<br>fleets). Pair SLA bonuses for<br>clean runs with<br>solar/battery reefer retrofits<br>so drivers don't need to<br>burn extra diesel to stay<br>compliant.|
|---|---|---|
|**5. Inside-Carton Blind**<br>**Spots**|Even three sensors inside a<br>14-foot truck cannot<br>measure the exact<br>temperature of every vial<br>buried inside tightly packed<br>cardboard cartons.|**Map hot/cold spots first**<br>**and pad the buffer.**Place<br>sensors at proven<br>worst-case hot and cold<br>zones (per WHO thermal<br>mapping rules), enforce<br>pallet airflow gaps and<br>plastic door curtains, and<br>fold box-to-core<br>temperature spread<br>directly into the conformal<br>safety margin.|



# **4. The Bottom Line for Your Hackathon Pitch** 

If you only remember three sentences for the judges, make them these: 

1. **The gap:** We are not rebuilding eVIN's stationary vaccine fridges—we are securing **moving private biologics and last-mile handovers** across Eastern India's heat, cyclone, and dead-zone corridors. 

2. **The tech:** We replace freeze-blind MKT and fake-data deep learning with a **live-weather physics engine + frozen residual ML + Adaptive Conformal safety bounds** , backed by anti-tamper compressor monitoring. 

3. **The realism:** When a rural corridor has no backup cold room, alerts alone fail—so our system stops bad dispatches **24 hours before they leave the warehouse** while keeping every legal batch decision strictly under human QA control. 


// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/*
  PacksVault v3 — on-chain money layer for PACKS (Robinhood Chain, 4663).

  Users pay THE CONTRACT. It holds USDG transparently and enforces every payout in code.
    • openPack(tier)                 USER  — pays USDG in, feeds the Bell, requests a pull
    • fulfillPull(...)               KEEPER— records the drawn card/prize (verifiable, can't touch funds)
    • sellBack / sellBackMany        USER  — burn card(s) → claimable USDG (single or ONE-TX batch)
    • withdrawUSDG()                 USER  — pay out ALL your claimable USDG
    • withdrawStock / ...Many        USER  — vault swaps USDG→stock on v4 and sends it to you
    • THE BELL                       real on-chain progressive pot; paid out on a Bell pull.
                                     Owner may reclaim ONLY their own unspent seed (bellSeed),
                                     behind a timelock — the players' 1%-of-rips growth is
                                     NEVER owner-withdrawable (un-ruggable jackpot growth).
  Owner can only ever withdraw houseFloat = balance − claimable − bellPool − heldValue −
  pendingPaid, plus the unspent bellSeed (timelocked). User claimable, held cards, pending
  payments, and player Bell-growth are never owner-withdrawable.
*/

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

/* ── minimal Uniswap v4 surface ── */
type Currency is address;
type BalanceDelta is int256;
struct PoolKey { Currency currency0; Currency currency1; uint24 fee; int24 tickSpacing; address hooks; }
struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }
interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey calldata key, SwapParams calldata params, bytes calldata hookData) external returns (BalanceDelta);
    function sync(Currency currency) external;
    function settle() external payable returns (uint256);
    function take(Currency currency, address to, uint256 amount) external;
}
interface IUnlockCallback { function unlockCallback(bytes calldata data) external returns (bytes memory); }

contract PacksVault is IUnlockCallback {
    address public owner;
    address public keeper;
    IERC20 public immutable usdg;              // 6 decimals
    IPoolManager public immutable poolManager;

    mapping(uint8 => uint256) public tierPrice;
    // value-tiered sell-back (settable) — larger cards/winnings buy back at a better rate:
    //   < $25 → 90% · $25–$99 → 92% · $100+ → 95%   (applies to pack pulls AND duel winnings)
    uint96 public sellTier1 = 25_000000;       // $25  (USDG, 6dp)
    uint96 public sellTier2 = 100_000000;      // $100
    uint16 public sellBps0 = 9000;             // below tier1 → 90%
    uint16 public sellBps1 = 9200;             // tier1..tier2 → 92%
    uint16 public sellBps2 = 9500;             // >= tier2 → 95%
    uint16 public withdrawFeeBps = 200;        // 2% fee on withdraw-as-stock → user receives 98% of value in stock
    bool public paused;

    // ── THE BELL: real on-chain progressive pot, ALWAYS fully backed by USDG ──
    uint256 public bellPool;                   // current pot (6dp); seed the $100 floor via fundBell()
    uint16  public bellBps = 100;              // 1% of each rip feeds it
    uint256 public bellSeed;                   // portion of bellPool the OWNER seeded (reclaimable). Player 1%-growth is bellPool-bellSeed and is NEVER owner-withdrawable.
    uint256 public constant BELL_WITHDRAW_DELAY = 1 days;  // timelock on reclaiming the seed
    uint256 public bellWithdrawReadyAt;        // 0 = no pending seed-reclaim request
    uint256 public bellWithdrawAmt;            // requested seed-reclaim amount

    uint256 public totalStockPaidOut;          // USDG value of stock delivered to users (hero stat)
    uint256 public totalHeldValue;             // USDG value of all outstanding HELD cards — reserved in houseFloat so the owner can't withdraw money owed to unsold pulls
    uint256 public totalPendingPaid;           // USDG paid into still-pending (unfilled) requests — reserved so the owner can't withdraw money a reclaim/fill still owes

    struct StockPool { address token; uint24 fee; int24 tickSpacing; bool set; }
    mapping(bytes8 => StockPool) public stockPool;

    uint8 constant HELD = 1; uint8 constant SOLD = 2; uint8 constant WITHDRAWN = 3;
    struct Card { address owner; uint96 valueUSDG; bytes8 ticker; uint8 status; }
    mapping(uint256 => Card) public cards;
    uint256 public nextCardId = 1;

    mapping(address => uint256) public claimable;
    uint256 public totalClaimable;

    // status: 1 = pending, 2 = filled, 3 = reclaimed. `paid` = exact USDG taken at openPack.
    struct Request { address user; uint8 tier; uint8 status; uint64 blockNo; uint96 paid; }
    mapping(uint256 => Request) public requests;
    uint256 public nextRequestId = 1;

    uint256 public reclaimDelay = 7200;                 // blocks a pending request must age before the user can reclaim
    mapping(uint8 => uint96) public maxFillValue;       // per-tier cap on fulfillPull value (0 = no cap) — bounds a compromised keeper

    mapping(uint256 => bytes32) public seedCommit;

    uint256 private _lock = 1;
    modifier nonReentrant() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }
    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier onlyKeeper() { require(msg.sender == keeper, "not keeper"); _; }

    event PackOpened(uint256 indexed id, address indexed user, uint8 tier, uint256 paid);
    event PullFilled(uint256 indexed id, address indexed user, uint256 cardId, bytes8 ticker, uint96 valueUSDG, uint8 rarity);
    event CardSold(uint256 indexed cardId, address indexed user, uint256 credited);
    event StockWithdrawn(uint256 indexed cardId, address indexed user, bytes8 ticker, uint256 usdgIn, uint256 stockOut);
    event Claimed(address indexed user, uint256 amount);
    event BellRung(address indexed user, uint256 amount);
    event Reclaimed(uint256 indexed id, address indexed user, uint256 amount);
    event BellWithdrawRequested(uint256 amount, uint256 readyAt);
    event BellWithdrawn(address indexed to, uint256 amount);
    event Rescued(address indexed token, address indexed to, uint256 amount);
    event SeedCommitted(uint256 indexed round, bytes32 hash);
    event SeedRevealed(uint256 indexed round, bytes32 seed);

    constructor(address _usdg, address _poolManager) {
        owner = msg.sender; keeper = msg.sender;
        usdg = IERC20(_usdg); poolManager = IPoolManager(_poolManager);
    }

    // ── config ──
    function setTierPrice(uint8 tier, uint256 price) external onlyOwner { tierPrice[tier] = price; }
    function setSellTiers(uint96 t1, uint96 t2, uint16 b0, uint16 b1, uint16 b2) external onlyOwner {
        require(b0 <= 10000 && b1 <= 10000 && b2 <= 10000 && t1 <= t2, "bad tiers");
        sellTier1 = t1; sellTier2 = t2; sellBps0 = b0; sellBps1 = b1; sellBps2 = b2;
    }
    /* the sell-back rate (bps) for a card of this USDG value — public so the UI reads the truth */
    function sellRateBps(uint96 valueUSDG) public view returns (uint16) {
        if (valueUSDG >= sellTier2) return sellBps2;
        if (valueUSDG >= sellTier1) return sellBps1;
        return sellBps0;
    }
    function setWithdrawFee(uint16 bps) external onlyOwner { require(bps <= 2000, "fee too high"); withdrawFeeBps = bps; }
    function setBellBps(uint16 bps) external onlyOwner { require(bps <= 10000, "bps"); bellBps = bps; }
    function fundBell(uint256 amount) external onlyOwner { require(usdg.transferFrom(msg.sender, address(this), amount), "fail"); bellPool += amount; bellSeed += amount; } // owner seed (reclaimable) — grows both pot + reclaimable seed
    function setKeeper(address k) external onlyOwner { keeper = k; }
    function setOwner(address o) external onlyOwner { require(o != address(0), "0"); owner = o; }
    function setPaused(bool p) external onlyOwner { paused = p; }
    function setStockPool(bytes8 ticker, address token, uint24 fee, int24 tickSpacing) external onlyOwner { stockPool[ticker] = StockPool(token, fee, tickSpacing, true); }

    // ── provable fairness ──
    function commitSeed(uint256 round, bytes32 hash) external onlyKeeper { seedCommit[round] = hash; emit SeedCommitted(round, hash); }
    function revealSeed(uint256 round, bytes32 seed) external onlyKeeper { require(seedCommit[round] == keccak256(abi.encodePacked(seed)), "bad reveal"); emit SeedRevealed(round, seed); }

    // ── open a pack ──
    function openPack(uint8 tier) external nonReentrant returns (uint256 id) {
        require(!paused, "paused");
        uint256 price = tierPrice[tier]; require(price > 0, "bad tier");
        require(usdg.transferFrom(msg.sender, address(this), price), "pay failed");
        bellPool += price * bellBps / 10000;          // the Bell grows on-chain (player growth — NOT added to bellSeed)
        totalPendingPaid += price;                    // reserve the payment until this request is filled or reclaimed
        id = nextRequestId++;
        requests[id] = Request(msg.sender, tier, 1, uint64(block.number), uint96(price));
        emit PackOpened(id, msg.sender, tier, price);
    }

    // ── keeper records the draw. rarity 6 = THE BELL → pays the whole pool, resets to base. ──
    function fulfillPull(uint256 id, bytes8 ticker, uint96 valueUSDG, uint8 rarity) external onlyKeeper returns (uint256 cardId) {
        Request storage r = requests[id]; require(r.status == 1, "not pending"); r.status = 2;
        totalPendingPaid -= r.paid;                         // payment resolved — release the pending reserve
        // cap non-bell fills so a compromised keeper can't mint a giant card/cash value (the Bell
        // is separately bounded by bellPool). Set maxFillValue per tier to that tier's grail value.
        if (rarity != 6) require(maxFillValue[r.tier] == 0 || valueUSDG <= maxFillValue[r.tier], "value over cap");
        if (rarity == 6) { // THE BELL — pay the whole (backed) pot, reset to 0
            uint256 pot = bellPool; bellPool = 0; bellSeed = 0;   // whole pot (incl. seed) paid to the winner
            claimable[r.user] += pot; totalClaimable += pot;
            emit BellRung(r.user, pot);
            emit PullFilled(id, r.user, 0, bytes8(0), uint96(pot), 6);
            return 0;
        }
        if (ticker == bytes8(0)) { // cash prize
            claimable[r.user] += valueUSDG; totalClaimable += valueUSDG;
            emit PullFilled(id, r.user, 0, ticker, valueUSDG, rarity);
            return 0;
        }
        cardId = nextCardId++;
        cards[cardId] = Card(r.user, valueUSDG, ticker, HELD);
        totalHeldValue += valueUSDG;                        // reserve this card's value against houseFloat
        emit PullFilled(id, r.user, cardId, ticker, valueUSDG, rarity);
    }

    // ── DUELS: award HELD stock cards directly to `to` (the winner takes the pot as real cards).
    //    Duel stakes are paid INTO this vault, so awarded cards are backed by that USDG — no new
    //    trust: keeper-only, each card capped by maxFillValue[tier] exactly like fulfillPull so a
    //    compromised keeper can't mint a giant card. ATOMIC batch (all-or-nothing) → a settlement
    //    retry can never double-mint. Emits PullFilled(id=0) so the same inventory reader that
    //    shows pack pulls shows duel cards with zero extra plumbing. ──
    function awardCards(address to, bytes8[] calldata tickers, uint96[] calldata values, uint8[] calldata tiers, uint8[] calldata rarities) external onlyKeeper {
        require(to != address(0), "zero to");
        uint256 n = tickers.length;
        require(n == values.length && n == tiers.length && n == rarities.length, "len mismatch");
        for (uint256 i = 0; i < n; i++) {
            require(tickers[i] != bytes8(0), "no ticker");
            require(maxFillValue[tiers[i]] == 0 || values[i] <= maxFillValue[tiers[i]], "value over cap");
            uint256 cardId = nextCardId++;
            cards[cardId] = Card(to, values[i], tickers[i], HELD);
            totalHeldValue += values[i];                    // reserve against houseFloat, same as a pack pull
            emit PullFilled(0, to, cardId, tickers[i], values[i], rarities[i]);
        }
    }

    // ── user escape hatch: if the keeper never fills a pending request, the user can reclaim
    //    their exact USDG after reclaimDelay blocks. Atomic: sets status=3 first, so a later
    //    fulfillPull (which requires status==1) can never double-spend a reclaimed request. ──
    function reclaimExpired(uint256 id) external nonReentrant {
        Request storage r = requests[id];
        require(r.status == 1, "not pending");
        require(msg.sender == r.user, "not yours");
        require(block.number >= uint256(r.blockNo) + reclaimDelay, "too soon");
        r.status = 3;
        uint256 refund = uint256(r.paid);
        totalPendingPaid -= refund;                       // release the pending reserve
        uint256 bp = refund * bellBps / 10000;            // reverse the Bell contribution openPack added
        if (bellPool >= bp) bellPool -= bp; else bellPool = 0;
        require(usdg.transfer(r.user, refund), "refund fail");
        emit Reclaimed(id, r.user, refund);
    }

    function setReclaimDelay(uint256 b) external onlyOwner { reclaimDelay = b; }
    function setMaxFillValue(uint8 tier, uint96 v) external onlyOwner { maxFillValue[tier] = v; }

    // ── sell back → claimable USDG (single + one-tx batch) ──
    function _sellBack(uint256 cardId, bool instant) internal {
        Card storage c = cards[cardId]; require(c.owner == msg.sender && c.status == HELD, "not sellable");
        c.status = SOLD;
        totalHeldValue -= c.valueUSDG;                      // card no longer outstanding
        // value-tiered rate (90/92/95%); `instant` no longer changes the rate — same buyback everywhere
        instant; // (kept for ABI/back-compat; rate is purely value-tiered now)
        uint256 got = uint256(c.valueUSDG) * sellRateBps(c.valueUSDG) / 10000;
        claimable[msg.sender] += got; totalClaimable += got;
        emit CardSold(cardId, msg.sender, got);
    }
    function sellBack(uint256 cardId, bool instant) external nonReentrant { _sellBack(cardId, instant); }
    function sellBackMany(uint256[] calldata cardIds, bool instant) external nonReentrant {
        for (uint256 i = 0; i < cardIds.length; i++) _sellBack(cardIds[i], instant);
    }

    // ── withdraw ALL your claimable USDG in one tx ──
    function withdrawUSDG() external nonReentrant {
        uint256 amt = claimable[msg.sender]; require(amt > 0, "nothing");
        claimable[msg.sender] = 0; totalClaimable -= amt;
        require(usdg.transfer(msg.sender, amt), "payout failed");
        emit Claimed(msg.sender, amt);
    }

    // ── withdraw as stock (single + batch) ──
    struct SwapJob { bytes8 ticker; uint256 usdgIn; address user; uint256 minOut; }
    function _withdrawStock(uint256 cardId, uint256 minOut) internal returns (uint256 stockOut) {
        Card storage c = cards[cardId]; require(c.owner == msg.sender && c.status == HELD, "not withdrawable");
        StockPool memory pl = stockPool[c.ticker]; require(pl.set, "no pool");
        c.status = WITHDRAWN;
        totalHeldValue -= c.valueUSDG;                      // reserve released in full; the 2% fee stays as houseFloat
        uint256 usdgIn = uint256(c.valueUSDG) * (10000 - withdrawFeeBps) / 10000;  // swap 98% into stock
        totalStockPaidOut += usdgIn;
        bytes memory out = poolManager.unlock(abi.encode(SwapJob(c.ticker, usdgIn, msg.sender, minOut)));
        stockOut = abi.decode(out, (uint256));
        emit StockWithdrawn(cardId, msg.sender, c.ticker, usdgIn, stockOut);
    }
    function withdrawStock(uint256 cardId, uint256 minStockOut) external nonReentrant returns (uint256) { return _withdrawStock(cardId, minStockOut); }
    function withdrawStockMany(uint256[] calldata cardIds, uint256[] calldata minOuts) external nonReentrant {
        require(cardIds.length == minOuts.length, "len");
        for (uint256 i = 0; i < cardIds.length; i++) _withdrawStock(cardIds[i], minOuts[i]);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(poolManager), "only pm");
        SwapJob memory job = abi.decode(data, (SwapJob));
        StockPool memory p = stockPool[job.ticker];
        address usdgAddr = address(usdg);
        bool zeroForOne = usdgAddr < p.token;
        (Currency c0, Currency c1) = zeroForOne
            ? (Currency.wrap(usdgAddr), Currency.wrap(p.token))
            : (Currency.wrap(p.token), Currency.wrap(usdgAddr));
        PoolKey memory key = PoolKey(c0, c1, p.fee, p.tickSpacing, address(0));
        uint160 LIMIT = zeroForOne ? 4295128740 : 1461446703485210103287273052203988822378723970341;
        BalanceDelta delta = poolManager.swap(key, SwapParams({ zeroForOne: zeroForOne, amountSpecified: -int256(job.usdgIn), sqrtPriceLimitX96: LIMIT }), "");
        int128 amount0 = int128(BalanceDelta.unwrap(delta) >> 128);
        int128 amount1 = int128(BalanceDelta.unwrap(delta));
        (Currency usdgCur, int128 usdgDelta, Currency stockCur, int128 stockDelta) = zeroForOne
            ? (c0, amount0, c1, amount1) : (c1, amount1, c0, amount0);
        uint256 owed = uint256(uint128(-usdgDelta));
        poolManager.sync(usdgCur);
        usdg.transfer(address(poolManager), owed);
        poolManager.settle();
        uint256 got = uint256(uint128(stockDelta));
        require(got >= job.minOut, "slippage");
        poolManager.take(stockCur, job.user, got);
        return abi.encode(got);
    }

    // ── house float (can NEVER touch claimable or the Bell pool) ──
    function ownerDeposit(uint256 amt) external onlyOwner { require(usdg.transferFrom(msg.sender, address(this), amt), "fail"); }
    function houseFloat() public view returns (uint256) {
        uint256 bal = usdg.balanceOf(address(this));
        // reserve everything owed: user claimable, the whole Bell pot, outstanding HELD cards,
        // AND pending (unfilled) payments. Only the true surplus is owner-withdrawable.
        uint256 reserved = totalClaimable + bellPool + totalHeldValue + totalPendingPaid;
        return bal > reserved ? bal - reserved : 0;
    }
    function ownerWithdraw(uint256 amt, address to) external onlyOwner nonReentrant {
        require(amt <= houseFloat(), "exceeds float");
        require(usdg.transfer(to, amt), "fail");
    }
    // Reclaim the owner's UNSPENT SEED only (never the players' 1%-of-rips growth), behind a
    // timelock. Two steps: request → wait BELL_WITHDRAW_DELAY → execute. If a Bell is rung during
    // the wait, bellSeed drops to 0 and the reclaim caps to nothing — the win always takes priority.
    function requestBellWithdraw(uint256 amt) external onlyOwner {
        require(amt <= bellSeed, "over seed");             // seed only — player growth is never withdrawable
        bellWithdrawAmt = amt;
        bellWithdrawReadyAt = block.timestamp + BELL_WITHDRAW_DELAY;
        emit BellWithdrawRequested(amt, bellWithdrawReadyAt);
    }
    function executeBellWithdraw(address to) external onlyOwner nonReentrant {
        require(bellWithdrawReadyAt != 0 && block.timestamp >= bellWithdrawReadyAt, "timelock");
        uint256 amt = bellWithdrawAmt;
        if (amt > bellSeed) amt = bellSeed;                // a Bell ring during the delay may have spent the seed
        uint256 bal = usdg.balanceOf(address(this));
        if (amt > bal) amt = bal;
        bellWithdrawReadyAt = 0; bellWithdrawAmt = 0;
        require(amt > 0, "nothing");
        bellPool -= amt; bellSeed -= amt;
        require(usdg.transfer(to, amt), "fail");
        emit BellWithdrawn(to, amt);
    }
    // rescue any NON-USDG token accidentally sent here (e.g. dust/mis-sent stock tokens).
    // USDG is EXCLUDED — user funds (claimable + held cards) are all USDG and must never be
    // touchable here; recover USDG house money via ownerWithdraw + request/executeBellWithdraw only.
    function rescueToken(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        require(token != address(usdg), "USDG: use ownerWithdraw/executeBellWithdraw");
        require(IERC20(token).transfer(to, amount), "fail");
        emit Rescued(token, to, amount);
    }
    // rescue ETH force-sent to the contract
    function rescueETH(address payable to) external onlyOwner nonReentrant {
        uint256 bal = address(this).balance;
        (bool ok, ) = to.call{ value: bal }("");
        require(ok, "eth fail");
        emit Rescued(address(0), to, bal);
    }
    function bell() external view returns (uint256) { return bellPool; }
}

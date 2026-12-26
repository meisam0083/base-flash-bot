// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

interface IAaveV3PoolLiquidation {
    function flashLoanSimple(
        address receiverAddress,
        address asset,
        uint256 amount,
        bytes calldata params,
        uint16 referralCode
    ) external;

    function liquidationCall(
        address collateralAsset,
        address debtAsset,
        address user,
        uint256 debtToCover,
        bool receiveAToken
    ) external;

    function getUserAccountData(address user)
        external
        view
        returns (
            uint256 totalCollateralBase,
            uint256 totalDebtBase,
            uint256 availableBorrowsBase,
            uint256 currentLiquidationThreshold,
            uint256 ltv,
            uint256 healthFactor
        );
}

interface IUniswapV3SwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

/// @notice Base-only Aave V3 flash-loan liquidation executor.
/// @dev Not audited. Deploy only after independent review and Base-fork tests.
contract BaseFlashLiquidator {
    uint256 public constant BASE_CHAIN_ID = 8453;
    uint256 private constant HEALTH_FACTOR_ONE = 1e18;

    address public constant AAVE_V3_POOL =
        0xA238Dd80C259a72e81d7e4664a9801593F98d1c5;
    address public constant UNISWAP_V3_ROUTER =
        0x2626664c2603336E57B271c5C0b26F421741e481;

    address public immutable pool;
    address public immutable router;
    address public owner;
    address public profitReceiver;
    bool public paused;
    bool private entered;
    bool private active;

    bytes32 private activeParamsHash;
    uint256 private initialDebtBalance;

    struct LiquidationParams {
        address borrower;
        address collateralAsset;
        address debtAsset;
        uint256 debtToCover;
        uint256 amountOutMinimum;
        uint256 minProfit;
        uint24 uniswapFee;
        uint256 deadline;
    }

    event LiquidationExecuted(
        address indexed borrower,
        address indexed collateralAsset,
        address indexed debtAsset,
        uint256 debtCovered,
        uint256 collateralSwapped,
        uint256 amountOut,
        uint256 flashLoanPremium,
        uint256 profitPaid,
        address profitReceiver
    );
    event ProfitReceiverChanged(address indexed previousReceiver, address indexed newReceiver);
    event PauseChanged(bool paused);
    event TokenRescued(address indexed token, address indexed recipient, uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    modifier nonReentrant() {
        require(!entered, "REENTRANCY");
        entered = true;
        _;
        entered = false;
    }

    constructor(address initialOwner, address initialProfitReceiver, address poolAddress, address routerAddress) {
        require(block.chainid == BASE_CHAIN_ID || block.chainid == 31337, "UNSUPPORTED_CHAIN");
        require(poolAddress != address(0) && routerAddress != address(0), "ZERO_PROTOCOL_ADDRESS");
        if (block.chainid == BASE_CHAIN_ID) {
            require(poolAddress == AAVE_V3_POOL && routerAddress == UNISWAP_V3_ROUTER, "INVALID_BASE_DEPLOYMENT");
        } else {
            require(poolAddress.code.length > 0 && routerAddress.code.length > 0, "MOCKS_REQUIRED");
        }
        pool = poolAddress;
        router = routerAddress;
        require(initialOwner != address(0), "ZERO_OWNER");
        require(initialProfitReceiver != address(0), "ZERO_RECEIVER");
        owner = initialOwner;
        profitReceiver = initialProfitReceiver;
    }

    function setProfitReceiver(address nextReceiver) external onlyOwner {
        require(!active, "EXECUTION_ACTIVE");
        require(nextReceiver != address(0), "ZERO_RECEIVER");
        address previous = profitReceiver;
        profitReceiver = nextReceiver;
        emit ProfitReceiverChanged(previous, nextReceiver);
    }

    function setPaused(bool nextPaused) external onlyOwner {
        require(!active, "EXECUTION_ACTIVE");
        paused = nextPaused;
        emit PauseChanged(nextPaused);
    }

    /// @notice Starts one atomic flash-loan liquidation and pays only verified net profit.
    /// @param p All amounts are raw token units. minProfit and amountOutMinimum are mandatory.
    function executeLiquidation(LiquidationParams calldata p)
        external
        onlyOwner
        nonReentrant
        returns (uint256 profitPaid)
    {
        require(block.chainid == BASE_CHAIN_ID || block.chainid == 31337, "UNSUPPORTED_CHAIN");
        require(!paused, "PAUSED");
        require(!active, "EXECUTION_ACTIVE");
        _validateParams(p);

        (, , , , , uint256 healthFactor) =
            IAaveV3PoolLiquidation(pool).getUserAccountData(p.borrower);
        require(healthFactor < HEALTH_FACTOR_ONE, "NOT_LIQUIDATABLE");

        initialDebtBalance = _balanceOf(p.debtAsset, address(this));
        bytes memory encoded = abi.encode(p);
        activeParamsHash = keccak256(encoded);
        active = true;

        IAaveV3PoolLiquidation(AAVE_V3_POOL).flashLoanSimple(
            address(this),
            p.debtAsset,
            p.debtToCover,
            encoded,
            0
        );

        active = false;
        activeParamsHash = bytes32(0);
        _safeApprove(p.debtAsset, pool, 0);

        uint256 finalDebtBalance = _balanceOf(p.debtAsset, address(this));
        require(finalDebtBalance >= initialDebtBalance + p.minProfit, "MIN_PROFIT_NOT_MET");
        profitPaid = finalDebtBalance - initialDebtBalance;
        _safeTransfer(p.debtAsset, profitReceiver, profitPaid);
        initialDebtBalance = 0;
    }

    /// @notice Aave V3 flash-loan callback. Only the configured Pool can call this.
    function executeOperation(
        address asset,
        uint256 amount,
        uint256 premium,
        address initiator,
        bytes calldata params
    ) external returns (bool) {
        require(msg.sender == AAVE_V3_POOL, "ONLY_AAVE_POOL");
        require(active && initiator == address(this), "INVALID_INITIATOR");
        require(keccak256(params) == activeParamsHash, "INVALID_CALLBACK_PARAMS");

        LiquidationParams memory p = abi.decode(params, (LiquidationParams));
        require(asset == p.debtAsset && amount == p.debtToCover, "FLASH_LOAN_MISMATCH");
        require(block.timestamp <= p.deadline, "DEADLINE_EXPIRED");

        uint256 collateralBefore = _balanceOf(p.collateralAsset, address(this));

        _safeApprove(p.debtAsset, AAVE_V3_POOL, 0);
        _safeApprove(p.debtAsset, AAVE_V3_POOL, amount);
        IAaveV3PoolLiquidation(AAVE_V3_POOL).liquidationCall(
            p.collateralAsset,
            p.debtAsset,
            p.borrower,
            amount,
            false
        );

        uint256 collateralAfter = _balanceOf(p.collateralAsset, address(this));
        require(collateralAfter > collateralBefore, "NO_COLLATERAL_RECEIVED");
        uint256 collateralReceived = collateralAfter - collateralBefore;
        uint256 amountOut;

        if (p.collateralAsset == p.debtAsset) {
            amountOut = collateralReceived;
            require(amountOut >= p.amountOutMinimum, "MIN_SWAP_OUTPUT_NOT_MET");
        } else {
            _safeApprove(p.collateralAsset, router, 0);
            _safeApprove(p.collateralAsset, UNISWAP_V3_ROUTER, collateralReceived);
            amountOut = IUniswapV3SwapRouter02(router).exactInputSingle(
                IUniswapV3SwapRouter02.ExactInputSingleParams({
                    tokenIn: p.collateralAsset,
                    tokenOut: p.debtAsset,
                    fee: p.uniswapFee,
                    recipient: address(this),
                    amountIn: collateralReceived,
                    amountOutMinimum: p.amountOutMinimum,
                    sqrtPriceLimitX96: 0
                })
            );
            _safeApprove(p.collateralAsset, UNISWAP_V3_ROUTER, 0);
        }

        uint256 requiredBalance = initialDebtBalance + amount + premium + p.minProfit;
        require(_balanceOf(p.debtAsset, address(this)) >= requiredBalance, "INSUFFICIENT_NET_PROFIT");

        _safeApprove(p.debtAsset, AAVE_V3_POOL, 0);
        _safeApprove(p.debtAsset, AAVE_V3_POOL, amount + premium);

        emit LiquidationExecuted(
            p.borrower,
            p.collateralAsset,
            p.debtAsset,
            amount,
            collateralReceived,
            amountOut,
            premium,
            _balanceOf(p.debtAsset, address(this)) - initialDebtBalance - amount - premium,
            profitReceiver
        );
        return true;
    }

    /// @notice Rescue is available only while paused and outside an active flash loan.
    function rescueToken(address token, address recipient, uint256 amount) external onlyOwner {
        require(paused && !active, "RESCUE_DISABLED");
        require(token != address(0) && recipient != address(0), "ZERO_ADDRESS");
        _safeTransfer(token, recipient, amount);
        emit TokenRescued(token, recipient, amount);
    }

    function _validateParams(LiquidationParams calldata p) private view {
        require(p.borrower != address(0), "ZERO_BORROWER");
        require(p.collateralAsset != address(0) && p.debtAsset != address(0), "ZERO_TOKEN");
        if (p.collateralAsset == p.debtAsset) {
            require(p.uniswapFee == 0, "UNUSED_FEE_MUST_BE_ZERO");
        } else {
            require(
                p.uniswapFee == 100 || p.uniswapFee == 500 || p.uniswapFee == 3000 || p.uniswapFee == 10000,
                "UNSUPPORTED_FEE_TIER"
            );
        }
        require(p.debtToCover > 0, "ZERO_DEBT_COVER");
        require(p.amountOutMinimum > 0 && p.minProfit > 0, "ZERO_PROTECTION");
        require(p.deadline >= block.timestamp && p.deadline <= block.timestamp + 120, "INVALID_DEADLINE");
        require(_hasCode(p.collateralAsset) && _hasCode(p.debtAsset), "TOKEN_NOT_CONTRACT");
    }

    function _hasCode(address account) private view returns (bool) {
        return account.code.length > 0;
    }

    function _balanceOf(address token, address account) private view returns (uint256 value) {
        (bool ok, bytes memory data) =
            token.staticcall(abi.encodeWithSelector(IERC20Minimal.balanceOf.selector, account));
        require(ok && data.length >= 32, "BALANCE_QUERY_FAILED");
        value = abi.decode(data, (uint256));
    }

    function _safeTransfer(address token, address recipient, uint256 amount) private {
        (bool ok, bytes memory data) =
            token.call(abi.encodeWithSelector(IERC20Minimal.transfer.selector, recipient, amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "TOKEN_TRANSFER_FAILED");
    }

    function _safeApprove(address token, address spender, uint256 amount) private {
        (bool ok, bytes memory data) =
            token.call(abi.encodeWithSelector(IERC20Minimal.approve.selector, spender, amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "TOKEN_APPROVE_FAILED");
    }
}

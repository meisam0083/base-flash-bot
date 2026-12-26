// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../contracts/BaseFlashLiquidator.sol";

interface Vm {
    function chainId(uint256 newChainId) external;
    function prank(address sender) external;
}

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "BALANCE");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount && balanceOf[from] >= amount, "TRANSFER_FROM");
        allowance[from][msg.sender] = allowed - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract MockAavePool {
    uint256 public healthFactor = 0.9e18;
    uint256 public premium = 1;
    uint256 public collateralAmount = 120;
    MockToken public debt;
    MockToken public collateral;

    constructor(MockToken debtToken, MockToken collateralToken) {
        debt = debtToken;
        collateral = collateralToken;
    }

    function setHealthFactor(uint256 value) external { healthFactor = value; }
    function setCollateralAmount(uint256 value) external { collateralAmount = value; }

    function getUserAccountData(address)
        external
        view
        returns (uint256,uint256,uint256,uint256,uint256,uint256)
    {
        return (1,1,0,0,0,healthFactor);
    }

    function flashLoanSimple(address receiver,address asset,uint256 amount,bytes calldata params,uint16) external {
        require(MockToken(asset).transfer(receiver, amount), "LOAN_TRANSFER");
        bool ok = BaseFlashLiquidator(receiver).executeOperation(asset, amount, premium, receiver, params);
        require(ok, "CALLBACK");
        require(MockToken(asset).transferFrom(receiver, address(this), amount + premium), "REPAY");
    }

    function liquidationCall(address,address,address,uint256 debtToCover,bool) external {
        require(debt.transferFrom(msg.sender, address(this), debtToCover), "DEBT_PULL");
        require(collateral.transfer(msg.sender, collateralAmount), "COLLATERAL_SEND");
    }
}

contract MockSwapRouter {
    uint256 public outputAmount;
    MockToken public debt;

    constructor(MockToken debtToken) { debt = debtToken; }
    function setOutputAmount(uint256 value) external { outputAmount = value; }

    function exactInputSingle(IUniswapV3SwapRouter02.ExactInputSingleParams calldata params) external payable returns (uint256) {
        require(MockToken(params.tokenIn).transferFrom(msg.sender, address(this), params.amountIn), "SWAP_PULL");
        require(outputAmount >= params.amountOutMinimum, "SLIPPAGE");
        require(debt.transfer(params.recipient, outputAmount), "SWAP_SEND");
        return outputAmount;
    }
}

contract BaseFlashLiquidatorTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    MockToken private debt;
    MockToken private collateral;
    MockAavePool private pool;
    MockSwapRouter private router;
    BaseFlashLiquidator private executor;
    address private constant BORROWER = address(0xBEEF);
    address private constant OUTSIDER = address(0xCAFE);

    function setUp() public {
        vm.chainId(31337);
        debt = new MockToken();
        collateral = new MockToken();
        pool = new MockAavePool(debt, collateral);
        router = new MockSwapRouter(debt);
        executor = new BaseFlashLiquidator(address(this), address(this), address(pool), address(router));

        debt.mint(address(pool), 10_000);
        debt.mint(address(router), 10_000);
        collateral.mint(address(pool), 10_000);
        router.setOutputAmount(120);
    }

    function _params() private view returns (BaseFlashLiquidator.LiquidationParams memory p) {
        p = BaseFlashLiquidator.LiquidationParams({
            borrower: BORROWER,
            collateralAsset: address(collateral),
            debtAsset: address(debt),
            debtToCover: 100,
            amountOutMinimum: 115,
            minProfit: 10,
            uniswapFee: 500,
            deadline: block.timestamp + 60
        });
    }

    function testExecutesAtomicLiquidationAndPaysOnlyNetProfit() public {
        uint256 beforeBalance = debt.balanceOf(address(this));
        uint256 profit = executor.executeLiquidation(_params());
        require(profit == 19, "PROFIT_VALUE");
        require(debt.balanceOf(address(this)) == beforeBalance + 19, "PROFIT_NOT_PAID");
        require(debt.balanceOf(address(executor)) == 0, "EXECUTOR_RETAINED_DEBT");
    }

    function testRejectsHealthyBorrower() public {
        pool.setHealthFactor(1.01e18);
        (bool ok,) = address(executor).call(
            abi.encodeWithSelector(executor.executeLiquidation.selector, _params())
        );
        require(!ok, "HEALTHY_ACCOUNT_ACCEPTED");
    }

    function testRejectsInsufficientSwapOutput() public {
        router.setOutputAmount(110);
        (bool ok,) = address(executor).call(
            abi.encodeWithSelector(executor.executeLiquidation.selector, _params())
        );
        require(!ok, "LOW_SWAP_OUTPUT_ACCEPTED");
    }

    function testRejectsInsufficientNetProfit() public {
        router.setOutputAmount(110);
        BaseFlashLiquidator.LiquidationParams memory p = _params();
        p.amountOutMinimum = 100;
        (bool ok,) = address(executor).call(
            abi.encodeWithSelector(executor.executeLiquidation.selector, p)
        );
        require(!ok, "LOW_NET_PROFIT_ACCEPTED");
    }

    function testOnlyOwnerCanExecute() public {
        vm.prank(OUTSIDER);
        (bool ok,) = address(executor).call(
            abi.encodeWithSelector(executor.executeLiquidation.selector, _params())
        );
        require(!ok, "NON_OWNER_EXECUTED");
    }

    function testCallbackCannotBeCalledDirectly() public {
        BaseFlashLiquidator.LiquidationParams memory p = _params();
        (bool ok,) = address(executor).call(
            abi.encodeWithSelector(
                executor.executeOperation.selector,
                address(debt),
                100,
                1,
                address(executor),
                abi.encode(p)
            )
        );
        require(!ok, "FAKE_CALLBACK_ACCEPTED");
    }

    function testPauseBlocksExecutionAndAllowsRescue() public {
        executor.setPaused(true);
        (bool ok,) = address(executor).call(
            abi.encodeWithSelector(executor.executeLiquidation.selector, _params())
        );
        require(!ok, "PAUSED_EXECUTION_ACCEPTED");
        debt.mint(address(executor), 25);
        executor.rescueToken(address(debt), address(this), 25);
        require(debt.balanceOf(address(executor)) == 0, "RESCUE_FAILED");
    }
}

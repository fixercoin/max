
use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_2022::spl_token_2022::{
    extension::{transfer_fee::TransferFeeConfig, BaseStateWithExtensions, StateWithExtensions},
    state::Mint as Mint2022,
};
use anchor_spl::token_interface::{
    self, Burn, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("EW15jESrC6Ka7oFqNjQwZee53Y8RXCsdd6KybgopA3Av");

const LP_DECIMALS: u8 = 9;
const MAX_FEE_BPS: u16 = 10_000;
const MIN_LIQUIDITY: u64 = 1_000;
const MAX_NAME_LEN: usize = 32;
const MAX_SYMBOL_LEN: usize = 10;

#[program]
pub mod max_dex {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        protocol_fee_share_bps: u16,
    ) -> Result<()> {
        require!(protocol_fee_share_bps <= MAX_FEE_BPS, DexError::InvalidFee);

        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.protocol_fee_share_bps = protocol_fee_share_bps;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn deploy_token(
        ctx: Context<DeployToken>,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
    ) -> Result<()> {
        require!(
            name.len() <= MAX_NAME_LEN && symbol.len() <= MAX_SYMBOL_LEN,
            DexError::MetadataTooLong
        );

        let token_info = &mut ctx.accounts.token_info;
        token_info.mint = ctx.accounts.mint.key();
        token_info.creator = ctx.accounts.authority.key();
        token_info.name = name;
        token_info.symbol = symbol;
        token_info.decimals = decimals;
        token_info.bump = ctx.bumps.token_info;

        if initial_supply > 0 {
            token_interface::mint_to(
                CpiContext::new(
                    ctx.accounts.token_program.to_account_info(),
                    MintTo {
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.authority_token_account.to_account_info(),
                        authority: ctx.accounts.authority.to_account_info(),
                    },
                ),
                initial_supply,
            )?;
        }
        Ok(())
    }

    pub fn get_token_info(ctx: Context<GetTokenInfo>) -> Result<()> {
        let info = &ctx.accounts.token_info;
        msg!("mint: {}", info.mint);
        msg!("creator: {}", info.creator);
        msg!("name: {}", info.name);
        msg!("symbol: {}", info.symbol);
        msg!("decimals: {}", info.decimals);
        msg!("supply: {}", ctx.accounts.mint.supply);
        Ok(())
    }

    pub fn create_pool(ctx: Context<CreatePool>, fee_bps: u16) -> Result<()> {
        require!(fee_bps <= MAX_FEE_BPS, DexError::InvalidFee);
        require!(
            ctx.accounts.mint_a.key() < ctx.accounts.mint_b.key(),
            DexError::InvalidMintOrder
        );
        reject_transfer_fee(&ctx.accounts.mint_a.to_account_info())?;
        reject_transfer_fee(&ctx.accounts.mint_b.to_account_info())?;

        let pool = &mut ctx.accounts.pool;
        pool.mint_a = ctx.accounts.mint_a.key();
        pool.mint_b = ctx.accounts.mint_b.key();
        pool.vault_a = ctx.accounts.vault_a.key();
        pool.vault_b = ctx.accounts.vault_b.key();
        pool.lp_mint = ctx.accounts.lp_mint.key();
        pool.creator = ctx.accounts.authority.key();
        pool.fee_bps = fee_bps;
        pool.protocol_fee_share_bps = ctx.accounts.config.protocol_fee_share_bps;
        pool.reserve_a = 0;
        pool.reserve_b = 0;
        pool.lp_supply = 0;
        pool.protocol_fees_a = 0;
        pool.protocol_fees_b = 0;
        pool.bump = ctx.bumps.pool;
        pool.authority_bump = ctx.bumps.pool_authority;
        Ok(())
    }

    pub fn add_liquidity(
        ctx: Context<ManagePool>,
        amount_a: u64,
        amount_b: u64,
        min_lp: u64,
    ) -> Result<()> {
        require!(amount_a > 0 && amount_b > 0, DexError::InvalidAmount);

        let pool = &ctx.accounts.pool;
        let is_first_deposit = pool.lp_supply == 0;
        let lp_total = if is_first_deposit {
            u64::try_from(isqrt(amount_a as u128 * amount_b as u128))
                .map_err(|_| error!(DexError::MathOverflow))?
        } else {
            require!(
                pool.reserve_a > 0 && pool.reserve_b > 0,
                DexError::InsufficientLiquidity
            );
            let by_a = pro_rata(amount_a, pool.reserve_a, pool.lp_supply)?;
            let by_b = pro_rata(amount_b, pool.reserve_b, pool.lp_supply)?;
            by_a.min(by_b)
        };
        let lp_to_user = if is_first_deposit {
            require!(lp_total > MIN_LIQUIDITY, DexError::InsufficientInitialLiquidity);
            lp_total - MIN_LIQUIDITY
        } else {
            lp_total
        };
        require!(lp_to_user > 0 && lp_to_user >= min_lp, DexError::Slippage);

        transfer_tokens(
            ctx.accounts.token_program_a.to_account_info(),
            ctx.accounts.user_token_a.to_account_info(),
            ctx.accounts.mint_a.to_account_info(),
            ctx.accounts.vault_a.to_account_info(),
            ctx.accounts.user.to_account_info(),
            amount_a,
            ctx.accounts.mint_a.decimals,
            &[],
        )?;
        transfer_tokens(
            ctx.accounts.token_program_b.to_account_info(),
            ctx.accounts.user_token_b.to_account_info(),
            ctx.accounts.mint_b.to_account_info(),
            ctx.accounts.vault_b.to_account_info(),
            ctx.accounts.user.to_account_info(),
            amount_b,
            ctx.accounts.mint_b.decimals,
            &[],
        )?;

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program_lp.to_account_info(),
                MintTo {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    to: ctx.accounts.user_lp.to_account_info(),
                    authority: ctx.accounts.pool_authority.to_account_info(),
                },
                signer,
            ),
            lp_to_user,
        )?;

        let pool = &mut ctx.accounts.pool;
        pool.reserve_a = pool
            .reserve_a
            .checked_add(amount_a)
            .ok_or(DexError::MathOverflow)?;
        pool.reserve_b = pool
            .reserve_b
            .checked_add(amount_b)
            .ok_or(DexError::MathOverflow)?;
        pool.lp_supply = pool
            .lp_supply
            .checked_add(lp_total)
            .ok_or(DexError::MathOverflow)?;
        Ok(())
    }

    pub fn remove_liquidity(
        ctx: Context<ManagePool>,
        lp_amount: u64,
        min_a: u64,
        min_b: u64,
    ) -> Result<()> {
        require!(lp_amount > 0, DexError::InvalidAmount);

        let pool = &ctx.accounts.pool;
        require!(pool.lp_supply > 0, DexError::InsufficientLiquidity);
        let amount_a = pro_rata(lp_amount, pool.reserve_a, pool.lp_supply)?;
        let amount_b = pro_rata(lp_amount, pool.reserve_b, pool.lp_supply)?;
        require!(amount_a >= min_a && amount_b >= min_b, DexError::Slippage);

        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_program_lp.to_account_info(),
                Burn {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    from: ctx.accounts.user_lp.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            lp_amount,
        )?;

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        transfer_tokens(
            ctx.accounts.token_program_a.to_account_info(),
            ctx.accounts.vault_a.to_account_info(),
            ctx.accounts.mint_a.to_account_info(),
            ctx.accounts.user_token_a.to_account_info(),
            ctx.accounts.pool_authority.to_account_info(),
            amount_a,
            ctx.accounts.mint_a.decimals,
            signer,
        )?;
        transfer_tokens(
            ctx.accounts.token_program_b.to_account_info(),
            ctx.accounts.vault_b.to_account_info(),
            ctx.accounts.mint_b.to_account_info(),
            ctx.accounts.user_token_b.to_account_info(),
            ctx.accounts.pool_authority.to_account_info(),
            amount_b,
            ctx.accounts.mint_b.decimals,
            signer,
        )?;

        let pool = &mut ctx.accounts.pool;
        pool.reserve_a -= amount_a;
        pool.reserve_b -= amount_b;
        pool.lp_supply -= lp_amount;
        Ok(())
    }

    pub fn swap(
        ctx: Context<ManagePool>,
        amount_in: u64,
        min_out: u64,
        a_to_b: bool,
    ) -> Result<()> {
        require!(amount_in > 0, DexError::InvalidAmount);

        let pool = &ctx.accounts.pool;
        let (reserve_in, reserve_out) = if a_to_b {
            (pool.reserve_a, pool.reserve_b)
        } else {
            (pool.reserve_b, pool.reserve_a)
        };
        require!(
            reserve_in > 0 && reserve_out > 0,
            DexError::InsufficientLiquidity
        );

        let fee_amount = amount_in as u128 * pool.fee_bps as u128 / 10_000;
        let protocol_fee =
            u64::try_from(fee_amount * pool.protocol_fee_share_bps as u128 / 10_000)
                .map_err(|_| error!(DexError::MathOverflow))?;
        let in_after_fee = amount_in as u128 - fee_amount;
        let numerator = in_after_fee
            .checked_mul(reserve_out as u128)
            .ok_or(DexError::MathOverflow)?;
        let amount_out = u64::try_from(numerator / (reserve_in as u128 + in_after_fee))
            .map_err(|_| error!(DexError::MathOverflow))?;
        require!(amount_out > 0 && amount_out >= min_out, DexError::Slippage);

        let (user_in, vault_in, mint_in, program_in, decimals_in) = if a_to_b {
            (
                ctx.accounts.user_token_a.to_account_info(),
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.mint_a.to_account_info(),
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.mint_a.decimals,
            )
        } else {
            (
                ctx.accounts.user_token_b.to_account_info(),
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.mint_b.to_account_info(),
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.mint_b.decimals,
            )
        };
        let (vault_out, user_out, mint_out, program_out, decimals_out) = if a_to_b {
            (
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.user_token_b.to_account_info(),
                ctx.accounts.mint_b.to_account_info(),
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.mint_b.decimals,
            )
        } else {
            (
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.user_token_a.to_account_info(),
                ctx.accounts.mint_a.to_account_info(),
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.mint_a.decimals,
            )
        };

        transfer_tokens(
            program_in,
            user_in,
            mint_in,
            vault_in,
            ctx.accounts.user.to_account_info(),
            amount_in,
            decimals_in,
            &[],
        )?;

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        transfer_tokens(
            program_out,
            vault_out,
            mint_out,
            user_out,
            ctx.accounts.pool_authority.to_account_info(),
            amount_out,
            decimals_out,
            signer,
        )?;

        let net_in = amount_in - protocol_fee;
        let pool = &mut ctx.accounts.pool;
        if a_to_b {
            pool.reserve_a += net_in;
            pool.protocol_fees_a += protocol_fee;
            pool.reserve_b -= amount_out;
        } else {
            pool.reserve_b += net_in;
            pool.protocol_fees_b += protocol_fee;
            pool.reserve_a -= amount_out;
        }
        Ok(())
    }

    pub fn withdraw_protocol_fees(
        ctx: Context<WithdrawProtocolFees>,
        amount_a: u64,
        amount_b: u64,
    ) -> Result<()> {
        let pool = &ctx.accounts.pool;
        require!(
            amount_a <= pool.protocol_fees_a && amount_b <= pool.protocol_fees_b,
            DexError::InsufficientProtocolFees
        );

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        if amount_a > 0 {
            transfer_tokens(
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.mint_a.to_account_info(),
                ctx.accounts.admin_token_a.to_account_info(),
                ctx.accounts.pool_authority.to_account_info(),
                amount_a,
                ctx.accounts.mint_a.decimals,
                signer,
            )?;
        }
        if amount_b > 0 {
            transfer_tokens(
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.mint_b.to_account_info(),
                ctx.accounts.admin_token_b.to_account_info(),
                ctx.accounts.pool_authority.to_account_info(),
                amount_b,
                ctx.accounts.mint_b.decimals,
                signer,
            )?;
        }

        let pool = &mut ctx.accounts.pool;
        pool.protocol_fees_a -= amount_a;
        pool.protocol_fees_b -= amount_b;
        Ok(())
    }
}

#[allow(clippy::too_many_arguments)]
fn transfer_tokens<'info>(
    token_program: AccountInfo<'info>,
    from: AccountInfo<'info>,
    mint: AccountInfo<'info>,
    to: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    amount: u64,
    decimals: u8,
    signer: &[&[&[u8]]],
) -> Result<()> {
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            token_program,
            TransferChecked {
                from,
                mint,
                to,
                authority,
            },
            signer,
        ),
        amount,
        decimals,
    )
}

fn reject_transfer_fee(mint: &AccountInfo) -> Result<()> {
    let data = mint.try_borrow_data()?;
    let state = StateWithExtensions::<Mint2022>::unpack(&data)
        .map_err(|_| error!(DexError::InvalidMint))?;
    require!(
        state.get_extension::<TransferFeeConfig>().is_err(),
        DexError::TransferFeeNotSupported
    );
    Ok(())
}

fn pro_rata(amount: u64, reserve: u64, supply: u64) -> Result<u64> {
    u64::try_from(amount as u128 * reserve as u128 / supply as u128)
        .map_err(|_| error!(DexError::MathOverflow))
}

fn isqrt(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = n;
    let mut y = (x + 1) / 2;
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(name: String, symbol: String, decimals: u8, initial_supply: u64)]
pub struct DeployToken<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    #[account(
        init,
        payer = authority,
        mint::decimals = decimals,
        mint::authority = authority,
        mint::freeze_authority = authority,
        mint::token_program = token_program,
    )]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = authority,
        space = 8 + TokenInfo::INIT_SPACE,
        seeds = [b"token_info", mint.key().as_ref()],
        bump
    )]
    pub token_info: Account<'info, TokenInfo>,
    #[account(
        init_if_needed,
        payer = authority,
        associated_token::mint = mint,
        associated_token::authority = authority,
        associated_token::token_program = token_program,
    )]
    pub authority_token_account: InterfaceAccount<'info, TokenAccount>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GetTokenInfo<'info> {
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(seeds = [b"token_info", mint.key().as_ref()], bump)]
    pub token_info: Account<'info, TokenInfo>,
}

#[derive(Accounts)]
pub struct CreatePool<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    pub token_program_lp: Interface<'info, TokenInterface>,
    pub mint_a: InterfaceAccount<'info, Mint>,
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = authority,
        space = 8 + Pool::INIT_SPACE,
        seeds = [b"pool", mint_a.key().as_ref(), mint_b.key().as_ref()],
        bump
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that owns the vaults and is the LP mint authority
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        seeds = [b"vault_a", pool.key().as_ref()],
        bump,
        token::mint = mint_a,
        token::authority = pool_authority,
        token::token_program = token_program_a,
    )]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init,
        payer = authority,
        seeds = [b"vault_b", pool.key().as_ref()],
        bump,
        token::mint = mint_b,
        token::authority = pool_authority,
        token::token_program = token_program_b,
    )]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init,
        payer = authority,
        seeds = [b"lp_mint", pool.key().as_ref()],
        bump,
        mint::decimals = LP_DECIMALS,
        mint::authority = pool_authority,
        mint::token_program = token_program_lp,
    )]
    pub lp_mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ManagePool<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    pub token_program_lp: Interface<'info, TokenInterface>,
    #[account(
        mut,
        seeds = [b"pool", pool.mint_a.as_ref(), pool.mint_b.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that signs vault transfers and LP minting
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump = pool.authority_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(address = pool.mint_a)]
    pub mint_a: InterfaceAccount<'info, Mint>,
    #[account(address = pool.mint_b)]
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(mut, address = pool.vault_a)]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.vault_b)]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.lp_mint)]
    pub lp_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_a,
        associated_token::authority = user,
        associated_token::token_program = token_program_a,
    )]
    pub user_token_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_b,
        associated_token::authority = user,
        associated_token::token_program = token_program_b,
    )]
    pub user_token_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = lp_mint,
        associated_token::authority = user,
        associated_token::token_program = token_program_lp,
    )]
    pub user_lp: InterfaceAccount<'info, TokenAccount>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawProtocolFees<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    #[account(
        mut,
        seeds = [b"pool", pool.mint_a.as_ref(), pool.mint_b.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that signs vault transfers
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump = pool.authority_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(address = pool.mint_a)]
    pub mint_a: InterfaceAccount<'info, Mint>,
    #[account(address = pool.mint_b)]
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(mut, address = pool.vault_a)]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.vault_b)]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = mint_a,
        associated_token::authority = admin,
        associated_token::token_program = token_program_a,
    )]
    pub admin_token_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = mint_b,
        associated_token::authority = admin,
        associated_token::token_program = token_program_b,
    )]
    pub admin_token_b: InterfaceAccount<'info, TokenAccount>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub protocol_fee_share_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct TokenInfo {
    pub mint: Pubkey,
    pub creator: Pubkey,
    #[max_len(32)]
    pub name: String,
    #[max_len(10)]
    pub symbol: String,
    pub decimals: u8,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub mint_a: Pubkey,
    pub mint_b: Pubkey,
    pub vault_a: Pubkey,
    pub vault_b: Pubkey,
    pub lp_mint: Pubkey,
    pub creator: Pubkey,
    pub fee_bps: u16,
    pub protocol_fee_share_bps: u16,
    pub reserve_a: u64,
    pub reserve_b: u64,
    pub lp_supply: u64,
    pub protocol_fees_a: u64,
    pub protocol_fees_b: u64,
    pub bump: u8,
    pub authority_bump: u8,
}

#[error_code]
pub enum DexError {
    #[msg("Fee must be between 0 and 10000 bps")]
    InvalidFee,
    #[msg("mint_a must be less than mint_b")]
    InvalidMintOrder,
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Slippage limit exceeded")]
    Slippage,
    #[msg("Pool has no liquidity")]
    InsufficientLiquidity,
    #[msg("First deposit must exceed the minimum liquidity lock")]
    InsufficientInitialLiquidity,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Name or symbol too long")]
    MetadataTooLong,
    #[msg("Invalid mint account")]
    InvalidMint,
    #[msg("Mints with the transfer fee extension are not supported")]
    TransferFeeNotSupported,
    #[msg("Requested amount exceeds accrued protocol fees")]
    InsufficientProtocolFees,
}
